import { safeStorage } from '@/utils/safeStorage';

// All amounts here are in whole rupees: stall prices never carry paise.

export interface BillLine {
  key: string;
  productName: string;
  colorName: string;
  unitPrice: number;
  quantity: number;
}

export type PaymentMode = 'UPI' | 'Cash';

export interface Bill {
  billNo: string;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  lines: BillLine[];
  subtotal: number;
  total: number;
  paymentMode: PaymentMode;
}

export const DEFAULT_DISCOUNT_PERCENT = 20;

const BILLS_KEY = 'storee_exhibition_bills';

const STORE_NAME = 'Storee';
const STORE_PHONE = '+91 83295 29225';
const STORE_INSTAGRAM = '@thestoree.in';

export const lineAmount = (line: BillLine) => line.unitPrice * line.quantity;

export const billDiscount = (bill: Pick<Bill, 'subtotal' | 'total'>) => bill.subtotal - bill.total;

/** Discount as a share of the subtotal, to one decimal place (20, 22.5, ...). */
export const discountPercent = (bill: Pick<Bill, 'subtotal' | 'total'>) =>
  bill.subtotal > 0 ? Math.round((billDiscount(bill) / bill.subtotal) * 1000) / 10 : 0;

const formatRupees = (amount: number) => amount.toLocaleString('en-IN');

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function loadBills(): Bill[] {
  try {
    const parsed = JSON.parse(safeStorage.get(BILLS_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Insert the bill, or replace the saved copy with the same number. Returns the full list, newest first. */
export function saveBill(bill: Bill): Bill[] {
  const bills = [bill, ...loadBills().filter((b) => b.billNo !== bill.billNo)];
  safeStorage.set(BILLS_KEY, JSON.stringify(bills));
  return bills;
}

export function nextBillNo(): string {
  const highest = loadBills().reduce((max, b) => Math.max(max, Number(b.billNo.replace(/\D/g, '')) || 0), 0);
  return `EX-${String(highest + 1).padStart(3, '0')}`;
}

/** Digits for a wa.me link, assuming India when only 10 digits are given. Empty string if the number is unusable. */
export function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length > 10 && digits.length <= 15) return digits;
  return '';
}

export function billMessage(bill: Bill): string {
  const discount = billDiscount(bill);
  const rows = bill.lines.map(
    (line, i) =>
      `${i + 1}. ${line.productName}${line.colorName ? ` (${line.colorName})` : ''} x ${line.quantity} = ₹${formatRupees(lineAmount(line))}`
  );
  return [
    `Hi ${bill.customerName || 'there'}, thank you for shopping with ${STORE_NAME}!`,
    '',
    `*Bill ${bill.billNo}* · ${formatDate(bill.createdAt)}`,
    ...rows,
    '',
    `Subtotal: ₹${formatRupees(bill.subtotal)}`,
    ...(discount > 0 ? [`Discount (${discountPercent(bill)}%): -₹${formatRupees(discount)}`] : []),
    `*Total paid: ₹${formatRupees(bill.total)}* (${bill.paymentMode})`,
    '',
    `Follow us on Instagram ${STORE_INSTAGRAM}`,
  ].join('\n');
}

export const whatsappLink = (bill: Bill) =>
  `https://wa.me/${whatsappNumber(bill.customerPhone)}?text=${encodeURIComponent(billMessage(bill))}`;

export const billFileName = (bill: Bill) => `Storee-Bill-${bill.billNo}.pdf`;

/** Build the bill as an A5 PDF. jsPDF is loaded on demand so it stays out of the shop bundle. */
export async function buildBillPdf(bill: Bill): Promise<File> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a5' });

  const left = 12;
  const right = 136;
  const qtyX = 92;
  const rateX = 112;
  const bottom = 195;
  // The built-in PDF fonts have no rupee glyph, so amounts are written with "Rs."
  const money = (amount: number) => `Rs. ${formatRupees(amount)}`;
  let y = 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text(STORE_NAME, left, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(`${STORE_PHONE}  |  Instagram ${STORE_INSTAGRAM}`, left, y + 6);

  doc.setTextColor(0);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(`Bill ${bill.billNo}`, right, y, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(formatDate(bill.createdAt), right, y + 6, { align: 'right' });

  y += 14;
  doc.setDrawColor(200);
  doc.line(left, y, right, y);
  y += 7;

  doc.setFontSize(10);
  doc.text(`Customer: ${bill.customerName || '-'}`, left, y);
  if (bill.customerPhone) doc.text(`Phone: ${bill.customerPhone}`, right, y, { align: 'right' });
  y += 9;

  const tableHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Item', left, y);
    doc.text('Qty', qtyX, y, { align: 'right' });
    doc.text('Rate', rateX, y, { align: 'right' });
    doc.text('Amount', right, y, { align: 'right' });
    y += 2.5;
    doc.line(left, y, right, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
  };
  tableHeader();

  bill.lines.forEach((line, i) => {
    const label = `${i + 1}. ${line.productName}${line.colorName ? ` - ${line.colorName}` : ''}`;
    const wrapped: string[] = doc.splitTextToSize(label, qtyX - left - 12);
    const rowHeight = wrapped.length * 4.6 + 2.4;
    if (y + rowHeight > bottom) {
      doc.addPage();
      y = 18;
      tableHeader();
    }
    doc.text(wrapped, left, y);
    doc.text(String(line.quantity), qtyX, y, { align: 'right' });
    doc.text(formatRupees(line.unitPrice), rateX, y, { align: 'right' });
    doc.text(formatRupees(lineAmount(line)), right, y, { align: 'right' });
    y += rowHeight;
  });

  if (y + 40 > bottom) {
    doc.addPage();
    y = 18;
  }
  doc.line(left, y, right, y);
  y += 7;

  const totalRow = (label: string, value: string) => {
    doc.text(label, rateX, y, { align: 'right' });
    doc.text(value, right, y, { align: 'right' });
    y += 6;
  };
  const discount = billDiscount(bill);
  totalRow('Subtotal', money(bill.subtotal));
  if (discount > 0) totalRow(`Discount (${discountPercent(bill)}%)`, `- ${money(discount)}`);
  y += 1;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  totalRow('Total', money(bill.total));
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(`Paid by ${bill.paymentMode}`, right, y, { align: 'right' });

  y += 14;
  doc.setFontSize(10);
  doc.setTextColor(0);
  doc.text('Thank you for shopping with us!', (left + right) / 2, y, { align: 'center' });

  return new File([doc.output('blob')], billFileName(bill), { type: 'application/pdf' });
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
