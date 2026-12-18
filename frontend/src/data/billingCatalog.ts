import type { Product } from '@/types';
import { PRODUCTS_DATA, standardPrints } from '@/data/products';
import { RAKHI_HAMPERS } from '@/data/hampers';
import { percentOff } from '@/utils/exhibitionBill';

/** One row of the billing page's product list. Prices are in whole rupees. */
export interface BillingItem {
  id: string;
  name: string;
  mrp: number;
  sellingPrice: number;
  /** The discount a new bill line starts with: it takes the MRP down to the selling price. */
  discountPercent: number;
  /** Print names to choose from; empty when the item has no print options. */
  prints: string[];
}

/** Stall prices are kept to the nearest ten rupees. */
const toTen = (amount: number) => Math.round(amount / 10) * 10;

const storePrints = (slug: string) =>
  (PRODUCTS_DATA.find((p) => p.slug === slug)?.variants || []).filter((v) => v.isActive).map((v) => v.colorName);

const NO_PRINTS = null;

// The stall price sheet: name, MRP, selling price, and where the print list comes from
// (a shop product's slug, NO_PRINTS, or undefined for the standard prints).
const PRICE_SHEET: [name: string, mrp: number, sellingPrice: number, printsFrom?: string | null][] = [
  ['Tote Bag', 1000, 750],
  ['Wet Bags', 450, 340, NO_PRINTS],
  ['Sunglasses Pouch', 300, 220, 'sunglasses-pouch'],
  ['Activity Bag', 1000, 750, 'activity-bag'],
  ['Duffle Bag', 900, 675, 'duffle-bag'],
  ['Kids Backpack Large', 1700, 1280, 'kids-bag'],
  ['Kids Backpack Medium', 1450, 1090, 'kids-bag'],
  ['Toddler Backpack Small', 1150, 860, 'toddlers-bag'],
  ['Crossbody Bag', 650, 490, 'crossbody-bag'],
  ['Pencil Pouch', 550, 410, 'pencil-pouch'],
  ['Medical Pouch', 450, 340, 'medicine-kit'],
  ['Dental Kit', 200, 150, 'dental-kit'],
  ['Toiletry Kit', 450, 340, 'toiletry-kit'],
  ['Shoes Pouch', 500, 375, 'shoe-pouch'],
  ['Accessories Pouch', 1000, 750, 'accessory-pouch'],
  ['Multipurpose Pouch', 1000, 750, 'multipurpose-pouch'],
  ['Foldable Travel Kit', 900, 675, 'foldable-travel-kit'],
  ['On-the-Go Foldable Pouch', 900, 675, 'on-the-go-foldable-pouch'],
  ['Pack A Week Kit', 2600, 1950, 'pack-a-week-kit'],
  ['Packing Cubes', 2500, 1900, 'packing-cubes'],
  ['Clear Pouch Large', 400, 300, NO_PRINTS],
  ['Clear Pouch Medium', 200, 150, NO_PRINTS],
  ['Clear Pouch Small', 133, 100, NO_PRINTS],
  ['Mini Backpack Keychain', 133, 100],
];

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

const sheetItems: BillingItem[] = PRICE_SHEET.map(([name, mrp, sellingPrice, printsFrom]) => ({
  id: `stall-${slugify(name)}`,
  name,
  mrp: toTen(mrp),
  sellingPrice: toTen(sellingPrice),
  discountPercent: percentOff(toTen(mrp), toTen(sellingPrice)),
  prints: printsFrom === NO_PRINTS ? [] : printsFrom ? storePrints(printsFrom) : [...standardPrints],
}));

// Hampers are not on the price sheet: they keep their shop price, less the default discount.
const hamperItem = (hamper: Product, discountPercent: number): BillingItem => {
  const mrp = Math.round(hamper.basePrice / 100);
  return {
    id: hamper.id,
    name: hamper.name,
    mrp,
    sellingPrice: Math.round(mrp * (1 - discountPercent / 100)),
    discountPercent,
    prints: (hamper.variants || []).filter((v) => v.isActive).map((v) => v.colorName),
  };
};

export const billingCatalog = (hamperDiscountPercent: number): BillingItem[] => [
  ...sheetItems,
  ...RAKHI_HAMPERS.filter((h) => h.isActive).map((h) => hamperItem(h, hamperDiscountPercent)),
];
