import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ChevronDown, Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import AdminTabs from '@/components/common/AdminTabs';
import { getAdminBills, saveAdminBill } from '@/services/api';
import {
  billDiscount,
  buildBillPdf,
  downloadFile,
  lineMrp,
  piecesToDeliver,
  type Bill,
} from '@/utils/exhibitionBill';

const ADMIN_EMAILS = ['thestoree.in@gmail.com', 'nawandar.kshitij@gmail.com', 'rajal.rathi293@gmail.com'];

const rupees = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;

const cardStyle = { background: '#FFFDF9', border: '1px solid #F0E0C6' };

/** Local calendar day of a bill, as YYYY-MM-DD, so bills group by the day they were raised in India. */
const dayKey = (iso: string) => {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

const dayLabel = (key: string) =>
  new Date(`${key}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

const sum = (bills: Bill[], pick: (bill: Bill) => number) => bills.reduce((total, bill) => total + pick(bill), 0);

/** One row per item, so the sheet can be filtered by product, print or delivery status. */
function billsCsv(bills: Bill[]): string {
  const cell = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
  const header = [
    'Bill no', 'Date', 'Time', 'Customer', 'Phone', 'Payment', 'Product', 'Print', 'Customisation',
    'Qty', 'MRP each', 'Amount', 'Delivery', 'Bill total',
  ];
  const rows = bills.flatMap((bill) =>
    bill.lines.map((line) => [
      bill.billNo, dayKey(bill.createdAt), timeLabel(bill.createdAt), bill.customerName, bill.customerPhone,
      bill.paymentMode, line.productName, line.colorName, line.customText || '', line.quantity, line.unitPrice,
      line.amount, line.toBeDelivered ? 'To be delivered' : 'Delivered', bill.total,
    ])
  );
  return [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

export default function AdminBills() {
  const { isAuthenticated, user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user && ADMIN_EMAILS.includes(user.email?.toLowerCase() || '');

  const [bills, setBills] = useState<Bill[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [day, setDay] = useState('');
  const [onlyToDeliver, setOnlyToDeliver] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchBills = async () => {
    setLoading(true);
    setFailed(false);
    try {
      setBills(await getAdminBills());
    } catch (err) {
      console.error('[AdminBills] Could not load bills:', err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated || !isAdmin) {
      navigate('/signin');
      return;
    }
    void fetchBills();
  }, [isAuthenticated, authLoading, isAdmin, navigate]);

  const days = useMemo(() => [...new Set(bills.map((b) => dayKey(b.createdAt)))], [bills]);

  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return bills.filter(
      (bill) =>
        (!day || dayKey(bill.createdAt) === day) &&
        (!onlyToDeliver || piecesToDeliver(bill) > 0) &&
        (!query ||
          [bill.billNo, bill.customerName, bill.customerPhone, ...bill.lines.map((l) => `${l.productName} ${l.customText || ''}`)]
            .some((text) => text.toLowerCase().includes(query)))
    );
  }, [bills, search, day, onlyToDeliver]);

  const byDay = useMemo(() => {
    const groups = new Map<string, Bill[]>();
    for (const bill of shown) {
      const key = dayKey(bill.createdAt);
      groups.set(key, [...(groups.get(key) || []), bill]);
    }
    return [...groups.entries()];
  }, [shown]);

  if (authLoading || !isAdmin) return null;

  const downloadPdf = async (bill: Bill) => {
    setBusyId(bill.id);
    try {
      downloadFile(await buildBillPdf(bill));
    } catch (err) {
      console.error('[AdminBills] Could not create the PDF:', err);
      toast.error('Could not create the PDF. Try again.');
    } finally {
      setBusyId(null);
    }
  };

  const exportCsv = () =>
    // The leading BOM makes Excel open the file as UTF-8.
    downloadFile(new File(['\uFEFF', billsCsv(shown)], `Storee-Bills-${day || 'all'}.csv`, { type: 'text/csv' }));

  /** Flip one item between delivered and to be delivered, and save the bill. */
  const setDelivered = async (bill: Bill, lineKey: string, toBeDelivered: boolean) => {
    const updated: Bill = {
      ...bill,
      updatedAt: new Date().toISOString(),
      lines: bill.lines.map((line) => (line.key === lineKey ? { ...line, toBeDelivered } : line)),
    };
    setBusyId(bill.id);
    try {
      await saveAdminBill(updated);
      setBills((current) => current.map((b) => (b.id === bill.id ? updated : b)));
    } catch (err) {
      console.error('[AdminBills] Could not update the bill:', bill.billNo, err);
      toast.error('Could not save the change. Try again.');
    } finally {
      setBusyId(null);
    }
  };

  const upi = sum(shown.filter((b) => b.paymentMode === 'UPI'), (b) => b.total);
  const stats = [
    { label: 'Bills', value: String(shown.length) },
    { label: 'Sales', value: rupees(sum(shown, (b) => b.total)) },
    { label: 'UPI', value: rupees(upi) },
    { label: 'Cash', value: rupees(sum(shown, (b) => b.total) - upi) },
    { label: 'Discount given', value: rupees(sum(shown, billDiscount)) },
    { label: 'Pieces to deliver', value: String(sum(shown, piecesToDeliver)) },
  ];

  return (
    <div className="min-h-screen" style={{ background: '#FDF6EC' }}>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-10 pb-20">
        <div className="mb-8 flex items-end justify-between gap-3">
          <div>
            <span className="section-label mb-1 block">Admin</span>
            <h1 className="font-serif text-2xl font-medium" style={{ color: '#2a2220' }}>Exhibition Bills</h1>
          </div>
          <Link to="/admin/billing" className="text-sm font-semibold" style={{ color: '#C4756E' }}>New bill</Link>
        </div>

        <AdminTabs />

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
          {stats.map(({ label, value }) => (
            <div key={label} className="rounded-2xl px-4 py-3" style={cardStyle}>
              <p className="text-xs" style={{ color: '#8a7e78' }}>{label}</p>
              <p className="font-serif text-lg font-medium" style={{ color: '#2a2220' }}>{value}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
          <input
            aria-label="Search bills"
            className="input"
            style={{ fontSize: '16px' }}
            type="search"
            placeholder="Search name, phone, bill no or item"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Day"
            className="input"
            style={{ fontSize: '16px' }}
            value={day}
            onChange={(e) => setDay(e.target.value)}
          >
            <option value="">All days</option>
            {days.map((key) => (
              <option key={key} value={key}>{dayLabel(key)}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center justify-between gap-3 mb-6">
          <label className="flex items-center gap-2 text-sm" style={{ color: '#4a443e' }}>
            <input type="checkbox" checked={onlyToDeliver} onChange={(e) => setOnlyToDeliver(e.target.checked)} />
            Only bills with items to deliver
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Refresh bills"
              className="w-10 h-10 flex items-center justify-center"
              style={{ color: '#6b635b' }}
              disabled={loading}
              onClick={() => void fetchBills()}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-sm font-semibold h-10 px-2"
              style={{ color: '#C4756E' }}
              disabled={shown.length === 0}
              onClick={exportCsv}
            >
              <FileSpreadsheet className="w-4 h-4" /> Export CSV
            </button>
          </div>
        </div>

        {failed ? (
          <p className="text-sm" style={{ color: '#b3261e' }}>Could not load the bills. Check the connection and refresh.</p>
        ) : loading && bills.length === 0 ? (
          <p className="text-sm" style={{ color: '#8a7e78' }}>Loading bills…</p>
        ) : shown.length === 0 ? (
          <p className="text-sm" style={{ color: '#8a7e78' }}>
            {bills.length === 0 ? 'No bills have been saved yet.' : 'No bills match these filters.'}
          </p>
        ) : (
          byDay.map(([key, dayBills]) => (
            <section key={key} className="rounded-2xl p-4 mb-4" style={cardStyle}>
              <div className="flex justify-between items-baseline mb-1">
                <h2 className="font-serif text-lg font-medium" style={{ color: '#2a2220' }}>{dayLabel(key)}</h2>
                <span className="text-sm font-semibold" style={{ color: '#2a2220' }}>
                  {dayBills.length} {dayBills.length === 1 ? 'bill' : 'bills'} · {rupees(sum(dayBills, (b) => b.total))}
                </span>
              </div>
              <ul>
                {dayBills.map((bill) => {
                  const open = openId === bill.id;
                  const toDeliver = piecesToDeliver(bill);
                  return (
                    <li key={bill.id} style={{ borderTop: '1px solid #F8EDDA' }}>
                      <button
                        type="button"
                        className="w-full flex items-center justify-between gap-3 py-3 text-left"
                        aria-expanded={open}
                        onClick={() => setOpenId(open ? null : bill.id)}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate" style={{ color: '#2a2220' }}>
                            {bill.customerName || 'Walk-in'}
                            {bill.customerPhone && <span className="font-normal" style={{ color: '#8a7e78' }}> · {bill.customerPhone}</span>}
                          </p>
                          <p className="text-xs" style={{ color: '#8a7e78' }}>
                            {bill.billNo} · {timeLabel(bill.createdAt)} · {bill.paymentMode}
                            {toDeliver > 0 && <span style={{ color: '#C4756E' }}> · {toDeliver} to deliver</span>}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className="text-sm font-semibold" style={{ color: '#2a2220' }}>{rupees(bill.total)}</span>
                          <ChevronDown
                            className="w-4 h-4 transition-transform"
                            style={{ color: '#8a7e78', transform: open ? 'rotate(180deg)' : undefined }}
                          />
                        </div>
                      </button>
                      {open && (
                        <div className="pb-3">
                          <ul className="rounded-xl px-3" style={{ background: '#FDF6EC' }}>
                            {bill.lines.map((line, i) => (
                              <li
                                key={line.key}
                                className="flex justify-between gap-3 py-2.5"
                                style={i > 0 ? { borderTop: '1px solid #F0E0C6' } : undefined}
                              >
                                <div className="min-w-0">
                                  <p className="text-sm" style={{ color: '#2a2220' }}>
                                    {line.quantity} × {line.productName}
                                  </p>
                                  <p className="text-xs break-words" style={{ color: '#8a7e78' }}>
                                    {[line.colorName, line.customText && `"${line.customText}"`].filter(Boolean).join(' · ')}
                                  </p>
                                  <label className="flex items-center gap-2 text-xs mt-1" style={{ color: line.toBeDelivered ? '#C4756E' : '#547254' }}>
                                    <input
                                      type="checkbox"
                                      checked={!line.toBeDelivered}
                                      disabled={busyId === bill.id}
                                      onChange={(e) => void setDelivered(bill, line.key, !e.target.checked)}
                                    />
                                    {line.toBeDelivered ? 'To be delivered' : 'Delivered'}
                                  </label>
                                </div>
                                <div className="text-right whitespace-nowrap">
                                  <p className="text-sm font-semibold" style={{ color: '#2a2220' }}>{rupees(line.amount)}</p>
                                  {line.amount !== lineMrp(line) && (
                                    <p className="text-xs line-through" style={{ color: '#8a7e78' }}>{rupees(lineMrp(line))}</p>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                          <div className="flex items-center justify-between mt-2">
                            <p className="text-xs" style={{ color: '#8a7e78' }}>
                              MRP {rupees(bill.subtotal)} · Discount {rupees(billDiscount(bill))}
                            </p>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1.5 text-sm font-semibold h-10 px-2"
                              style={{ color: '#C4756E' }}
                              disabled={busyId === bill.id}
                              onClick={() => void downloadPdf(bill)}
                            >
                              <Download className="w-4 h-4" /> PDF
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
        {bills.length >= 500 && (
          <p className="text-xs" style={{ color: '#8a7e78' }}>Showing the latest 500 bills.</p>
        )}
      </div>
    </div>
  );
}
