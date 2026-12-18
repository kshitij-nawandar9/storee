import { LOGO_PATH } from '@/utils/logo';
import { safeStorage } from '@/utils/safeStorage';

// All amounts here are in whole rupees: stall prices never carry paise.

export interface BillLine {
  key: string;
  productName: string;
  colorName: string;
  unitPrice: number;
  quantity: number;
  /** What the customer pays for this line, after its own discount. */
  amount: number;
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

/** Line value at full price, before any discount. */
export const lineMrp = (line: Pick<BillLine, 'unitPrice' | 'quantity'>) => line.unitPrice * line.quantity;

/** Share of `full` that was taken off to reach `paid`, to one decimal place (20, 22.5, ...). */
export const percentOff = (full: number, paid: number) =>
  full > 0 ? Math.round(((full - paid) / full) * 1000) / 10 : 0;

/** Sum of the line amounts, before any rounding of the bill total. */
export const itemsTotal = (bill: Pick<Bill, 'lines'>) => bill.lines.reduce((sum, line) => sum + line.amount, 0);

/** Difference between the charged total and the sum of the lines: negative when rounded down. */
export const roundOff = (bill: Pick<Bill, 'lines' | 'total'>) => bill.total - itemsTotal(bill);

export const billDiscount = (bill: Pick<Bill, 'subtotal' | 'total'>) => bill.subtotal - bill.total;

/** Overall discount as a share of the subtotal. */
export const discountPercent = (bill: Pick<Bill, 'subtotal' | 'total'>) => percentOff(bill.subtotal, bill.total);

const signedRupees = (amount: number) => `${amount < 0 ? '-' : '+'}₹${formatRupees(Math.abs(amount))}`;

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

/**
 * Next invoice number, e.g. STR-181226-101: the date (DDMMYY) then a running number.
 * The running number starts at 101 each day and continues from the day's highest saved bill.
 */
export function nextBillNo(): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  const prefix = `STR-${two(now.getDate())}${two(now.getMonth() + 1)}${two(now.getFullYear() % 100)}-`;
  const highest = loadBills()
    .filter((b) => b.billNo.startsWith(prefix))
    .reduce((max, b) => Math.max(max, Number(b.billNo.slice(prefix.length)) || 0), 100);
  return `${prefix}${highest + 1}`;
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
  const rounding = roundOff(bill);
  const rows = bill.lines.map((line, i) => {
    const mrp = lineMrp(line);
    const was = line.amount < mrp ? ` (MRP ₹${formatRupees(mrp)}, ${percentOff(mrp, line.amount)}% off)` : '';
    return `${i + 1}. ${line.productName}${line.colorName ? ` (${line.colorName})` : ''} x ${line.quantity} = ₹${formatRupees(line.amount)}${was}`;
  });
  return [
    `Hi ${bill.customerName || 'there'}, thank you for shopping with ${STORE_NAME}!`,
    '',
    `*Bill ${bill.billNo}* · ${formatDate(bill.createdAt)}`,
    ...rows,
    '',
    `MRP total: ₹${formatRupees(bill.subtotal)}`,
    ...(rounding !== 0 ? [`Round off: ${signedRupees(rounding)}`] : []),
    ...(discount > 0 ? [`You saved: ₹${formatRupees(discount)} (${discountPercent(bill)}%)`] : []),
    `*Total paid: ₹${formatRupees(bill.total)}* (${bill.paymentMode})`,
    '',
    `Follow us on Instagram ${STORE_INSTAGRAM}`,
  ].join('\n');
}

export const whatsappLink = (bill: Bill) =>
  `https://wa.me/${whatsappNumber(bill.customerPhone)}?text=${encodeURIComponent(billMessage(bill))}`;

export const billFileName = (bill: Bill) => `Storee-Bill-${bill.billNo}.pdf`;

type Rgb = [number, number, number];

// Brand colours taken from the logo.
const NAVY: Rgb = [47, 80, 105];
const GOLD: Rgb = [217, 164, 65];
const INK: Rgb = [42, 34, 32];
const MUTED: Rgb = [122, 114, 108];
const HAIRLINE: Rgb = [232, 224, 214];
const ZEBRA: Rgb = [250, 246, 241];
const LOGO_BACKDROP: Rgb = [255, 248, 246];

/**
 * Load the logo for the PDF, plus its own background colour (read from a corner pixel)
 * so the header band behind it matches exactly. Null if it cannot be loaded.
 */
async function loadLogo(): Promise<{ dataUrl: string; backdrop: Rgb } | null> {
  try {
    const image = new Image();
    image.src = LOGO_PATH;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0);
    const [r, g, b] = context.getImageData(2, 2, 1, 1).data;
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.92), backdrop: [r, g, b] };
  } catch {
    return null;
  }
}

/** Build the bill as an A5 PDF. jsPDF is loaded on demand so it stays out of the shop bundle. */
export async function buildBillPdf(bill: Bill): Promise<File> {
  const [{ jsPDF }, logo] = await Promise.all([import('jspdf'), loadLogo()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a5' });

  const pageWidth = 148;
  const pageHeight = 210;
  const left = 12;
  const right = pageWidth - 12;
  const qtyX = 76;
  const rateX = 93;
  const discX = 110;
  const bottom = pageHeight - 26;
  // The built-in PDF fonts have no rupee glyph, so amounts are written with "Rs."
  const money = (amount: number) => `Rs. ${formatRupees(amount)}`;

  const font = (style: 'normal' | 'bold', size: number, color: Rgb = INK) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const caption = (text: string, x: number, y: number, align: 'left' | 'right' = 'left') => {
    font('bold', 7, MUTED);
    doc.text(text.toUpperCase(), x, y, { align });
  };

  // Header band, in the logo's own background colour so the logo sits flush on it.
  const headerHeight = 40;
  doc.setFillColor(...(logo?.backdrop ?? LOGO_BACKDROP));
  doc.rect(0, 0, pageWidth, headerHeight, 'F');
  doc.setFillColor(...GOLD);
  doc.rect(0, headerHeight, pageWidth, 0.8, 'F');

  if (logo) {
    doc.addImage(logo.dataUrl, 'JPEG', left - 3, 3, 34, 34);
  } else {
    font('bold', 22, NAVY);
    doc.text(STORE_NAME, left, 24);
  }

  font('bold', 17, NAVY);
  doc.text('INVOICE', right, 16, { align: 'right' });
  font('bold', 10);
  doc.text(bill.billNo, right, 23.5, { align: 'right' });
  font('normal', 8.5, MUTED);
  doc.text(formatDate(bill.createdAt), right, 29, { align: 'right' });

  let y = headerHeight + 11;

  caption('Billed to', left, y);
  caption('Payment', right, y, 'right');
  y += 5.5;
  font('bold', 11);
  doc.text(bill.customerName || 'Walk-in customer', left, y);
  doc.text(bill.paymentMode, right, y, { align: 'right' });
  if (bill.customerPhone) {
    font('normal', 9, MUTED);
    doc.text(bill.customerPhone, left, y + 5);
  }
  y += 13;

  const tableHeader = () => {
    doc.setFillColor(...NAVY);
    doc.roundedRect(left, y, right - left, 8, 1.5, 1.5, 'F');
    font('bold', 8, [255, 255, 255]);
    doc.text('ITEM', left + 4, y + 5.3);
    doc.text('QTY', qtyX, y + 5.3, { align: 'right' });
    doc.text('MRP', rateX, y + 5.3, { align: 'right' });
    doc.text('DISC', discX, y + 5.3, { align: 'right' });
    doc.text('AMOUNT', right - 4, y + 5.3, { align: 'right' });
    y += 8;
  };
  tableHeader();

  bill.lines.forEach((line, i) => {
    const name: string[] = doc.splitTextToSize(line.productName, qtyX - left - 14);
    const rowHeight = name.length * 4.4 + (line.colorName ? 4.2 : 0) + 5;
    if (y + rowHeight > bottom) {
      doc.addPage();
      y = 14;
      tableHeader();
    }
    if (i % 2 === 1) {
      doc.setFillColor(...ZEBRA);
      doc.rect(left, y, right - left, rowHeight, 'F');
    }
    const textY = y + 5.6;
    font('bold', 9.5);
    doc.text(name, left + 4, textY);
    if (line.colorName) {
      font('normal', 8, MUTED);
      doc.text(line.colorName, left + 4, textY + name.length * 4.4);
    }
    font('normal', 9.5);
    doc.text(String(line.quantity), qtyX, textY, { align: 'right' });
    doc.text(formatRupees(line.unitPrice), rateX, textY, { align: 'right' });
    const off = percentOff(lineMrp(line), line.amount);
    doc.text(off > 0 ? `${off}%` : '-', discX, textY, { align: 'right' });
    font('bold', 9.5);
    doc.text(formatRupees(line.amount), right - 4, textY, { align: 'right' });
    y += rowHeight;
  });

  doc.setDrawColor(...HAIRLINE);
  doc.setLineWidth(0.3);
  doc.line(left, y, right, y);

  if (y + 40 > bottom) {
    doc.addPage();
    y = 14;
  }
  y += 8;

  const totalsLeft = 78;
  const totalRow = (label: string, value: string, color: Rgb = INK) => {
    font('normal', 9.5, MUTED);
    doc.text(label, totalsLeft, y);
    font('normal', 9.5, color);
    doc.text(value, right - 4, y, { align: 'right' });
    y += 6;
  };
  const itemDiscount = bill.subtotal - itemsTotal(bill);
  const rounding = roundOff(bill);
  totalRow('MRP total', money(bill.subtotal));
  if (itemDiscount > 0) totalRow('Discount', `- ${money(itemDiscount)}`, [31, 143, 78]);
  if (rounding !== 0) totalRow('Round off', `${rounding < 0 ? '-' : '+'} ${money(Math.abs(rounding))}`);

  doc.setFillColor(...NAVY);
  doc.roundedRect(totalsLeft - 4, y - 2, right - totalsLeft + 4, 11, 2, 2, 'F');
  font('bold', 10, [255, 255, 255]);
  doc.text('TOTAL', totalsLeft, y + 5.2);
  font('bold', 13, [255, 255, 255]);
  doc.text(money(bill.total), right - 4, y + 5.6, { align: 'right' });
  const saved = billDiscount(bill);
  if (saved > 0) {
    font('bold', 8.5, [31, 143, 78]);
    doc.text(`You saved ${money(saved)} (${discountPercent(bill)}%)`, right - 4, y + 15, { align: 'right' });
  }

  // Footer, pinned to the bottom of the last page.
  const footerY = pageHeight - 18;
  doc.setFillColor(...GOLD);
  doc.rect(left, footerY - 6, right - left, 0.4, 'F');
  font('bold', 10, NAVY);
  doc.text('Thank you for shopping with us!', pageWidth / 2, footerY, { align: 'center' });
  font('normal', 8, MUTED);
  doc.text(`${STORE_PHONE}   |   Instagram ${STORE_INSTAGRAM}`, pageWidth / 2, footerY + 5.5, { align: 'center' });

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
