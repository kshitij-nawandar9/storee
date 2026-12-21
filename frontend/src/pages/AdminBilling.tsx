import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { CloudOff, Download, FilePlus2, MessageCircle, Minus, Plus, Send, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { billingCatalog } from '@/data/billingCatalog';
import { getAdminBills, saveAdminBill } from '@/services/api';
import {
  DEFAULT_DISCOUNT_PERCENT,
  billDiscount,
  buildBillPdf,
  customerMessage,
  downloadFile,
  lineMrp,
  loadBills,
  markBillSynced,
  mergeServerBills,
  newBillId,
  nextBillNo,
  piecesToDeliver,
  saveBill,
  whatsappLink,
  whatsappNumber,
  type Bill,
  type BillLine,
  type PaymentMode,
} from '@/utils/exhibitionBill';

const ADMIN_EMAILS = ['thestoree.in@gmail.com', 'nawandar.kshitij@gmail.com', 'rajal.rathi293@gmail.com'];

const CATALOG = billingCatalog(DEFAULT_DISCOUNT_PERCENT);

const rupees = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;

// 16px text stops iOS Safari zooming the page when a field is focused.
const fieldStyle = { fontSize: '16px' };
const cardStyle = { background: '#FFFDF9', border: '1px solid #F0E0C6' };
const labelClass = 'block text-xs font-semibold mb-1.5';
const labelStyle = { color: '#6b635b' };

/** A bill line while it is being edited. */
interface DraftLine extends Omit<BillLine, 'amount'> {
  /** Rupees taken off each piece. */
  unitDiscount: number;
  /** Empty means "MRP less the discount on each piece"; otherwise the line amount typed by hand. */
  amountInput: string;
}

const wholeRupees = (input: string) => Math.max(0, Math.round(Number(input) || 0));

/** The per-piece discount that best matches a line amount, so it carries over when the quantity changes. */
const unitDiscountFor = (line: DraftLine, amount: number) =>
  Math.max(0, Math.round((lineMrp(line) - amount) / line.quantity));

/** What the customer pays for a line: the typed amount if there is one, else MRP less the discount on each piece. */
const lineNet = (line: DraftLine) =>
  line.amountInput.trim() !== ''
    ? wholeRupees(line.amountInput)
    : Math.max(0, line.unitPrice - line.unitDiscount) * line.quantity;

/** Rupees taken off the whole line. */
const lineDiscount = (line: DraftLine) => Math.max(0, lineMrp(line) - lineNet(line));

/**
 * Spread a typed bill total across the items, in proportion to what each one currently costs,
 * so the item amounts always add up to the total exactly. Leftover rupees from rounding go to
 * the items with the largest fractions.
 */
function spreadTotal(lines: DraftLine[], target: number): DraftLine[] {
  const current = lines.map(lineNet);
  const weights = current.some((amount) => amount > 0) ? current : lines.map(lineMrp);
  const weightSum = weights.reduce((sum, w) => sum + w, 0);
  if (weightSum === 0) return lines;

  const exact = weights.map((w) => (w * target) / weightSum);
  const amounts = exact.map(Math.floor);
  let leftover = target - amounts.reduce((sum, a) => sum + a, 0);
  const byFraction = exact.map((value, i) => ({ i, fraction: value - amounts[i] })).sort((a, b) => b.fraction - a.fraction);
  for (const { i } of byFraction) {
    if (leftover <= 0) break;
    amounts[i] += 1;
    leftover -= 1;
  }

  return lines.map((line, i) => setLineAmountTo(line, amounts[i]));
}

const setLineAmountTo = (line: DraftLine, amount: number): DraftLine => ({
  ...line,
  amountInput: String(amount),
  unitDiscount: unitDiscountFor(line, amount),
});

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

export default function AdminBilling() {
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user && ADMIN_EMAILS.includes(user.email?.toLowerCase() || '');

  const [productId, setProductId] = useState('');
  const [print, setPrint] = useState('');
  // The customisation typed for each piece being added, by position. Pieces left blank have none.
  const [customTexts, setCustomTexts] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);

  const [lines, setLines] = useState<DraftLine[]>([]);
  // The bill-level fields while they are being typed in, kept as raw text. The final amount also
  // remembers the items as they were when typing began, so each keystroke re-spreads from there.
  const [billDraft, setBillDraft] = useState<{ field: 'discount' | 'final'; text: string; base: DraftLine[] } | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('UPI');
  // Set once the bill is first saved, so later actions update the same bill.
  const [saved, setSaved] = useState<{ id: string; billNo: string; createdAt: string } | null>(null);
  const [bills, setBills] = useState<Bill[]>(loadBills);
  const [busy, setBusy] = useState(false);
  // The item discount or amount field being typed in, kept as raw text so it can be cleared and retyped.
  const [lineDraft, setLineDraft] = useState<{ key: string; field: 'discount' | 'amount'; text: string } | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated || !isAdmin) navigate('/signin');
  }, [isAuthenticated, authLoading, isAdmin, navigate]);

  // A PDF that was built but could not be shared in the same tap, kept for the next tap.
  const readyPdf = useRef<{ signature: string; file: File } | null>(null);

  // Warm up the PDF library so the first bill is built quickly enough to share within the tap.
  useEffect(() => {
    void import('jspdf');
  }, []);

  // Upload one bill. A failure is left for the next sync, since the bill is already kept on the phone.
  const uploadBill = async (bill: Bill) => {
    try {
      await saveAdminBill(bill);
      setBills(markBillSynced(bill));
    } catch (err) {
      console.warn('[Billing] Bill not uploaded yet:', bill.billNo, err);
    }
  };

  // Pull the server's bills, then upload any this phone still holds that the server does not.
  const syncing = useRef(false);
  const syncBills = async () => {
    if (syncing.current) return;
    syncing.current = true;
    try {
      const merged = mergeServerBills(await getAdminBills());
      setBills(merged);
      for (const bill of merged.filter((b) => !b.synced)) await uploadBill(bill);
    } catch (err) {
      console.warn('[Billing] Could not sync bills:', err);
    } finally {
      syncing.current = false;
    }
  };
  const syncBillsRef = useRef(syncBills);
  syncBillsRef.current = syncBills;

  // Sync when the page opens and whenever the network comes back.
  useEffect(() => {
    if (!isAdmin) return;
    const run = () => void syncBillsRef.current();
    run();
    window.addEventListener('online', run);
    return () => window.removeEventListener('online', run);
  }, [isAdmin]);

  const product = CATALOG.find((p) => p.id === productId);

  const subtotal = lines.reduce((sum, line) => sum + lineMrp(line), 0);
  // The total is always the sum of the item amounts; the bill-level fields edit the items.
  const total = lines.reduce((sum, line) => sum + lineNet(line), 0);
  const totals = { subtotal, total };
  const discount = billDiscount(totals);
  const todaysBills = useMemo(() => bills.filter((b) => isToday(b.createdAt)), [bills]);
  const todaysSales = todaysBills.reduce((sum, b) => sum + b.total, 0);
  const pendingCount = bills.filter((b) => !b.synced).length;

  if (authLoading) return null;

  if (!isAdmin) return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: '#FDF6EC' }}>
      <p className="text-sm" style={{ color: '#8a7e78' }}>Access denied. Admin privileges required.</p>
    </div>
  );

  const selectProduct = (id: string) => {
    setProductId(id);
    setPrint(CATALOG.find((p) => p.id === id)?.prints[0] || '');
    setCustomTexts([]);
    setQuantity(1);
  };

  const addLine = () => {
    if (!product) {
      toast.error('Select a product first');
      return;
    }
    // Pieces with the same customisation (or none) share a line; each different one gets its own.
    const pieces = new Map<string, { custom: string; quantity: number }>();
    for (let i = 0; i < quantity; i++) {
      const custom = (customTexts[i] || '').trim();
      const key = `${product.id}:${print}${custom ? `:${custom.toLowerCase()}` : ''}`;
      const piece = pieces.get(key);
      if (piece) piece.quantity += 1;
      else pieces.set(key, { custom, quantity: 1 });
    }

    let next = lines;
    for (const [key, { custom, quantity: count }] of pieces) {
      next = next.some((line) => line.key === key)
        ? next.map((line) =>
            line.key === key ? { ...line, quantity: line.quantity + count, amountInput: '' } : line
          )
        : [
            ...next,
            {
              key,
              productName: product.name,
              colorName: print,
              ...(custom ? { customText: custom } : {}),
              // A customised piece is made after the sale, so it starts as still to be delivered.
              toBeDelivered: custom !== '',
              unitPrice: product.mrp,
              quantity: count,
              unitDiscount: product.mrp - product.sellingPrice,
              amountInput: '',
            },
          ];
    }
    setLines(next);
    setCustomTexts([]);
    setQuantity(1);
  };

  const editLine = (key: string, change: (line: DraftLine) => DraftLine) =>
    setLines(lines.map((line) => (line.key === key ? change(line) : line)));

  // A typed line amount belongs to the old quantity, so it falls back to the discount on each piece.
  const changeLineQuantity = (key: string, delta: number) =>
    editLine(key, (line) => ({ ...line, quantity: Math.max(1, line.quantity + delta), amountInput: '' }));

  // Typing an amount also updates the discount on each piece to match it.
  const setLineAmount = (key: string, value: string) =>
    editLine(key, (line) => {
      if (value.trim() === '') return { ...line, amountInput: '' };
      const next = { ...line, amountInput: value };
      return { ...next, unitDiscount: unitDiscountFor(next, lineNet(next)) };
    });

  // Typing a line discount sets the line amount to MRP less that many rupees.
  const setLineDiscount = (key: string, value: string) =>
    editLine(key, (line) => setLineAmountTo(line, Math.max(0, lineMrp(line) - wholeRupees(value))));

  // Typing a bill discount or a final amount spreads the new total across the items;
  // clearing the field puts the items back as they were when typing began.
  const setBillField = (field: 'discount' | 'final', value: string) => {
    const base = billDraft?.base ?? lines;
    setBillDraft({ field, text: value, base });
    if (value.trim() === '') {
      setLines(base);
      return;
    }
    const baseMrp = base.reduce((sum, line) => sum + lineMrp(line), 0);
    const target = field === 'final' ? wholeRupees(value) : Math.max(0, baseMrp - wholeRupees(value));
    setLines(spreadTotal(base, target));
  };

  const removeLine = (key: string) => setLines(lines.filter((line) => line.key !== key));

  /** Validate the form, save the bill and return it. Returns null (after a toast) if it is not ready. */
  const commitBill = (needsPhone: boolean): Bill | null => {
    if (lines.length === 0) {
      toast.error('Add at least one item');
      return null;
    }
    const overpriced = lines.find((line) => lineNet(line) > lineMrp(line));
    if (overpriced) {
      toast.error(`${overpriced.productName}: amount is more than its MRP`);
      return null;
    }
    if (total > subtotal) {
      toast.error('Final amount is more than the MRP total');
      return null;
    }
    if (needsPhone && !whatsappNumber(customerPhone)) {
      toast.error('Enter a valid customer WhatsApp number');
      return null;
    }
    const meta = saved || { id: newBillId(), billNo: nextBillNo(), createdAt: new Date().toISOString() };
    const bill: Bill = {
      ...meta,
      updatedAt: new Date().toISOString(),
      synced: false,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      lines: lines.map((line) => ({
        key: line.key,
        productName: line.productName,
        colorName: line.colorName,
        ...(line.customText ? { customText: line.customText } : {}),
        ...(line.toBeDelivered ? { toBeDelivered: true } : {}),
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        amount: lineNet(line),
      })),
      subtotal,
      total,
      paymentMode,
    };
    setSaved(meta);
    // Saved on the phone first, so the bill survives a dropped connection; the upload follows.
    setBills(saveBill(bill));
    void uploadBill(bill);
    return bill;
  };

  /** Open the customer's WhatsApp chat with the thank-you message. A link like this cannot carry a file. */
  const messageCustomer = () => {
    const bill = commitBill(true);
    if (!bill) return;
    // Opened straight from the tap, so mobile browsers do not block it as a popup.
    window.open(whatsappLink(bill), '_blank', 'noopener');
  };

  const reportPdfError = (err: unknown) => {
    // The share sheet rejects with AbortError when it is simply dismissed.
    if (err instanceof DOMException && err.name === 'AbortError') return;
    console.error('[Billing] PDF action failed:', err);
    toast.error('Could not create the PDF. Try again.');
  };

  const downloadPdf = async (bill: Bill) => {
    setBusy(true);
    try {
      downloadFile(await buildBillPdf(bill));
    } catch (err) {
      reportPdfError(err);
    } finally {
      setBusy(false);
    }
  };

  /** Hand the PDF to the phone's share sheet, where WhatsApp sends it as a document. */
  const sendPdf = async () => {
    const bill = commitBill(false);
    if (!bill) return;
    // Identifies the bill's content, ignoring the timestamp that changes on every tap.
    const signature = JSON.stringify({ ...bill, updatedAt: '', synced: false });
    setBusy(true);
    try {
      const file =
        readyPdf.current?.signature === signature ? readyPdf.current.file : await buildBillPdf(bill);
      const withCaption = { files: [file], text: customerMessage(bill, true) };
      const payload = navigator.canShare?.(withCaption) ? withCaption : { files: [file] };
      if (!navigator.canShare?.(payload)) {
        downloadFile(file);
        toast('Sharing is not supported on this browser, so the PDF was downloaded instead.');
        return;
      }
      try {
        await navigator.share(payload);
        readyPdf.current = null;
      } catch (err) {
        // Some browsers refuse to share once the tap has "expired" while the PDF was being built.
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          readyPdf.current = { signature, file };
          toast('PDF is ready. Tap Send again.');
        } else {
          throw err;
        }
      }
    } catch (err) {
      reportPdfError(err);
    } finally {
      setBusy(false);
    }
  };

  const startNewBill = () => {
    setLines([]);
    setCustomerName('');
    setCustomerPhone('');
    setPaymentMode('UPI');
    setSaved(null);
    setProductId('');
    setPrint('');
    setCustomTexts([]);
    setQuantity(1);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="min-h-screen" style={{ background: '#FDF6EC' }}>
      <div className="max-w-xl mx-auto px-4 pt-8 pb-24">
        <div className="mb-6">
          <span className="section-label mb-1 block">Admin</span>
          <h1 className="font-serif text-2xl font-medium" style={{ color: '#2a2220' }}>
            Billing{saved ? ` · ${saved.billNo}` : ''}
          </h1>
          <Link to="/admin/bills" className="text-sm font-semibold mt-1 inline-block" style={{ color: '#C4756E' }}>
            View all bills
          </Link>
        </div>

        {/* Add item */}
        <section className="rounded-2xl p-4 mb-4" style={cardStyle}>
          <label className={labelClass} style={labelStyle} htmlFor="bill-product">Product</label>
          <select
            id="bill-product"
            className="input mb-3"
            style={fieldStyle}
            value={productId}
            onChange={(e) => selectProduct(e.target.value)}
          >
            <option value="">Select product</option>
            {CATALOG.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {rupees(p.sellingPrice)} (MRP {rupees(p.mrp)})
              </option>
            ))}
          </select>

          <label className={labelClass} style={labelStyle} htmlFor="bill-colour">Print</label>
          <select
            id="bill-colour"
            className="input mb-3"
            style={fieldStyle}
            value={print}
            onChange={(e) => setPrint(e.target.value)}
            disabled={!product || product.prints.length === 0}
          >
            {(!product || product.prints.length === 0) && (
              <option value="">{product ? 'No print options' : 'Select product first'}</option>
            )}
            {product?.prints.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>

          <span className={labelClass} style={labelStyle}>Quantity</span>
          <div className="flex mb-3">
            <div className="flex items-center rounded-full" style={{ border: '1.5px solid #F0E0C6' }}>
              <button
                type="button"
                aria-label="Decrease quantity"
                className="w-11 h-11 flex items-center justify-center"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-8 text-center font-semibold" aria-live="polite">{quantity}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                className="w-11 h-11 flex items-center justify-center"
                onClick={() => setQuantity((q) => q + 1)}
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          <span className={labelClass} style={labelStyle}>
            Customisation (optional){quantity > 1 ? ' · one per piece' : ''}
          </span>
          {Array.from({ length: quantity }, (_, i) => (
            <input
              key={i}
              aria-label={quantity > 1 ? `Customisation for piece ${i + 1}` : 'Customisation'}
              className="input mb-2"
              style={fieldStyle}
              type="text"
              maxLength={100}
              placeholder={quantity > 1 ? `Piece ${i + 1}: name or text` : 'Name or text to put on the product'}
              value={customTexts[i] || ''}
              onChange={(e) => {
                const texts = Array.from({ length: quantity }, (_, j) => customTexts[j] || '');
                texts[i] = e.target.value;
                setCustomTexts(texts);
              }}
              disabled={!product}
            />
          ))}

          <button type="button" className="btn-primary w-full mt-1" onClick={addLine}>
            <Plus className="w-4 h-4" /> Add to bill
          </button>
        </section>

        {/* Items */}
        <section className="rounded-2xl p-4 mb-4" style={cardStyle}>
          <h2 className="font-serif text-lg font-medium mb-2" style={{ color: '#2a2220' }}>Items</h2>
          {lines.length === 0 ? (
            <p className="text-sm py-3" style={{ color: '#8a7e78' }}>No items yet. Add a product above.</p>
          ) : (
            <ul>
              {lines.map((line) => (
                <li key={line.key} className="py-3" style={{ borderTop: '1px solid #F8EDDA' }}>
                  <div className="flex justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold" style={{ color: '#2a2220' }}>{line.productName}</p>
                      <p className="text-xs" style={{ color: '#8a7e78' }}>
                        {line.colorName ? `${line.colorName} · ` : ''}MRP {rupees(line.unitPrice)} each
                      </p>
                      {line.customText && (
                        <p className="text-xs break-words" style={{ color: '#C4756E' }}>Customisation: "{line.customText}"</p>
                      )}
                    </div>
                    <div className="text-right whitespace-nowrap">
                      <p
                        className="text-sm font-semibold"
                        style={{ color: lineNet(line) > lineMrp(line) ? '#b3261e' : '#2a2220' }}
                      >
                        {rupees(lineNet(line))}
                      </p>
                      {lineNet(line) !== lineMrp(line) && (
                        <p className="text-xs line-through" style={{ color: '#8a7e78' }}>{rupees(lineMrp(line))}</p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 mt-2">
                    <div>
                      <label className={labelClass} style={labelStyle} htmlFor={`disc-${line.key}`}>Discount (₹)</label>
                      <input
                        id={`disc-${line.key}`}
                        className="input"
                        style={{ ...fieldStyle, padding: '0.55rem 0.9rem' }}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={
                          lineDraft?.key === line.key && lineDraft.field === 'discount'
                            ? lineDraft.text
                            : String(lineDiscount(line))
                        }
                        onFocus={(e) => {
                          setLineDraft({ key: line.key, field: 'discount', text: String(lineDiscount(line)) });
                          e.target.select();
                        }}
                        onChange={(e) => {
                          setLineDraft({ key: line.key, field: 'discount', text: e.target.value });
                          setLineDiscount(line.key, e.target.value);
                        }}
                        onBlur={() => setLineDraft(null)}
                      />
                    </div>
                    <div>
                      <label className={labelClass} style={labelStyle} htmlFor={`amt-${line.key}`}>Amount (₹)</label>
                      <input
                        id={`amt-${line.key}`}
                        className="input font-semibold"
                        style={{ ...fieldStyle, padding: '0.55rem 0.9rem' }}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={
                          lineDraft?.key === line.key && lineDraft.field === 'amount'
                            ? lineDraft.text
                            : String(lineNet(line))
                        }
                        onFocus={(e) => {
                          setLineDraft({ key: line.key, field: 'amount', text: String(lineNet(line)) });
                          e.target.select();
                        }}
                        onChange={(e) => {
                          setLineDraft({ key: line.key, field: 'amount', text: e.target.value });
                          setLineAmount(line.key, e.target.value);
                        }}
                        onBlur={() => setLineDraft(null)}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between mt-2">
                    <div className="flex items-center rounded-full" style={{ border: '1.5px solid #F0E0C6' }}>
                      <button
                        type="button"
                        aria-label={`Decrease ${line.productName} quantity`}
                        className="w-10 h-10 flex items-center justify-center"
                        onClick={() => changeLineQuantity(line.key, -1)}
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="w-8 text-center text-sm font-semibold">{line.quantity}</span>
                      <button
                        type="button"
                        aria-label={`Increase ${line.productName} quantity`}
                        className="w-10 h-10 flex items-center justify-center"
                        onClick={() => changeLineQuantity(line.key, 1)}
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${line.productName}`}
                      className="w-10 h-10 flex items-center justify-center"
                      style={{ color: '#C4756E' }}
                      onClick={() => removeLine(line.key)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div
                    className="grid grid-cols-2 mt-2 rounded-full overflow-hidden"
                    style={{ border: '1.5px solid #F0E0C6' }}
                    role="radiogroup"
                    aria-label={`${line.productName} delivery`}
                  >
                    {[
                      { label: 'Delivered', value: false },
                      { label: 'To be delivered', value: true },
                    ].map((option) => {
                      const selected = Boolean(line.toBeDelivered) === option.value;
                      return (
                        <button
                          key={option.label}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className="h-10 text-xs font-semibold"
                          style={{ background: selected ? '#C4756E' : 'transparent', color: selected ? '#fff' : '#6b635b' }}
                          onClick={() => editLine(line.key, (l) => ({ ...l, toBeDelivered: option.value }))}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Totals */}
        <section className="rounded-2xl p-4 mb-4" style={cardStyle}>
          <div className="flex justify-between text-sm mb-3" style={{ color: '#4a443e' }}>
            <span>MRP total</span>
            <span className="font-semibold">{rupees(subtotal)}</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass} style={labelStyle} htmlFor="bill-discount">Discount (₹)</label>
              <input
                id="bill-discount"
                className="input"
                style={fieldStyle}
                type="number"
                inputMode="numeric"
                min={0}
                disabled={lines.length === 0}
                value={billDraft?.field === 'discount' ? billDraft.text : String(Math.max(0, discount))}
                onFocus={(e) => {
                  setBillDraft({ field: 'discount', text: String(Math.max(0, discount)), base: lines });
                  e.target.select();
                }}
                onChange={(e) => setBillField('discount', e.target.value)}
                onBlur={() => setBillDraft(null)}
              />
            </div>
            <div>
              <label className={labelClass} style={labelStyle} htmlFor="bill-final">Final amount (₹)</label>
              <input
                id="bill-final"
                className="input font-semibold"
                style={fieldStyle}
                type="number"
                inputMode="numeric"
                min={0}
                disabled={lines.length === 0}
                value={billDraft?.field === 'final' ? billDraft.text : String(total)}
                onFocus={(e) => {
                  setBillDraft({ field: 'final', text: String(total), base: lines });
                  e.target.select();
                }}
                onChange={(e) => setBillField('final', e.target.value)}
                onBlur={() => setBillDraft(null)}
              />
            </div>
          </div>

          <div className="flex justify-between text-sm mt-3" style={{ color: total > subtotal ? '#b3261e' : '#4a443e' }}>
            <span>{total > subtotal ? 'Final amount is above the MRP total' : 'Total discount'}</span>
            {total <= subtotal && <span className="font-semibold">-{rupees(discount)}</span>}
          </div>
          <div
            className="flex justify-between items-baseline mt-3 pt-3"
            style={{ borderTop: '1px solid #F8EDDA', color: '#2a2220' }}
          >
            <span className="font-semibold">Total</span>
            <span className="font-serif text-2xl font-medium">{rupees(total)}</span>
          </div>
        </section>

        {/* Customer */}
        <section className="rounded-2xl p-4 mb-4" style={cardStyle}>
          <label className={labelClass} style={labelStyle} htmlFor="bill-name">Customer name</label>
          <input
            id="bill-name"
            className="input mb-3"
            style={fieldStyle}
            autoComplete="off"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
          />
          <label className={labelClass} style={labelStyle} htmlFor="bill-phone">WhatsApp number</label>
          <input
            id="bill-phone"
            className="input mb-3"
            style={fieldStyle}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="10-digit mobile number"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
          />
          <span className={labelClass} style={labelStyle}>Paid by</span>
          <div className="flex gap-2">
            {(['UPI', 'Cash'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={paymentMode === mode}
                className="flex-1 h-11 rounded-full text-sm font-semibold"
                style={{
                  background: paymentMode === mode ? '#3d2b2b' : 'transparent',
                  color: paymentMode === mode ? '#FDF6EC' : '#6b635b',
                  border: `1.5px solid ${paymentMode === mode ? '#3d2b2b' : '#F0E0C6'}`,
                }}
                onClick={() => setPaymentMode(mode)}
              >
                {mode}
              </button>
            ))}
          </div>
        </section>

        {/* Actions */}
        <section className="flex flex-col gap-2 mb-8">
          <button
            type="button"
            className="btn-primary w-full"
            style={{ background: '#1f8f4e', padding: '0.95rem 1.75rem' }}
            disabled={busy}
            onClick={() => void sendPdf()}
          >
            <Send className="w-4 h-4" /> Send PDF on WhatsApp
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-outline" onClick={messageCustomer}>
              <MessageCircle className="w-4 h-4" /> Say thanks
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={busy}
              onClick={() => {
                const bill = commitBill(false);
                if (bill) void downloadPdf(bill);
              }}
            >
              <Download className="w-4 h-4" /> Download PDF
            </button>
          </div>
          <p className="text-xs px-1" style={{ color: '#8a7e78' }}>
            Send PDF opens your phone's share sheet: choose WhatsApp, then the customer. If the customer is not in
            your chats yet, tap Say thanks first; it opens a chat with their number, and they will then be at the
            top of the list.
          </p>
          <button type="button" className="btn-ghost w-full" onClick={startNewBill}>
            <FilePlus2 className="w-4 h-4" /> New bill
          </button>
        </section>

        {/* Today's bills */}
        <section className="rounded-2xl p-4" style={cardStyle}>
          <div className="flex justify-between items-baseline mb-2">
            <h2 className="font-serif text-lg font-medium" style={{ color: '#2a2220' }}>
              Today · {todaysBills.length} {todaysBills.length === 1 ? 'bill' : 'bills'}
            </h2>
            <span className="text-sm font-semibold" style={{ color: '#2a2220' }}>{rupees(todaysSales)}</span>
          </div>
          {todaysBills.length === 0 ? (
            <p className="text-sm py-2" style={{ color: '#8a7e78' }}>Bills you send or download today appear here.</p>
          ) : (
            <ul>
              {todaysBills.map((bill) => (
                <li
                  key={bill.id}
                  className="flex items-center justify-between gap-3 py-2.5"
                  style={{ borderTop: '1px solid #F8EDDA' }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate" style={{ color: '#2a2220' }}>
                      {bill.billNo} · {bill.customerName || 'Walk-in'}
                    </p>
                    <p className="text-xs" style={{ color: '#8a7e78' }}>
                      {rupees(bill.total)} · {bill.paymentMode}
                      {piecesToDeliver(bill) > 0 && (
                        <span style={{ color: '#C4756E' }}> · {piecesToDeliver(bill)} to deliver</span>
                      )}
                      {!bill.synced && <span style={{ color: '#b3261e' }}> · not on server yet</span>}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Download bill ${bill.billNo}`}
                    className="w-10 h-10 flex items-center justify-center flex-shrink-0"
                    style={{ color: '#C4756E' }}
                    disabled={busy}
                    onClick={() => void downloadPdf(bill)}
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {pendingCount > 0 ? (
            <div
              className="flex items-center justify-between gap-3 mt-3 rounded-xl px-3 py-2"
              style={{ background: 'rgba(179,38,30,0.06)' }}
            >
              <p className="text-xs flex items-center gap-2" style={{ color: '#b3261e' }}>
                <CloudOff className="w-4 h-4 flex-shrink-0" />
                {pendingCount} {pendingCount === 1 ? 'bill is' : 'bills are'} saved on this phone only, waiting for the
                network.
              </p>
              <button
                type="button"
                className="text-xs font-semibold underline flex-shrink-0 h-10 px-1"
                style={{ color: '#b3261e' }}
                onClick={() => void syncBills()}
              >
                Retry
              </button>
            </div>
          ) : (
            <p className="text-xs mt-3" style={{ color: '#8a7e78' }}>All bills are saved to the server.</p>
          )}
        </section>
      </div>
    </div>
  );
}
