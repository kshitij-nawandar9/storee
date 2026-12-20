import type { Product } from '@/types';
import { standardPrints } from '@/data/products';
import { RAKHI_HAMPERS } from '@/data/hampers';

/** One row of the billing page's product list. Prices are in whole rupees. */
export interface BillingItem {
  id: string;
  name: string;
  mrp: number;
  sellingPrice: number;
  /** Print names to choose from; empty when the item has no print options. */
  prints: string[];
}

/** Stall prices are kept to the nearest ten rupees. */
const toTen = (amount: number) => Math.round(amount / 10) * 10;

const NO_PRINTS = false;

// The stall price sheet: name, MRP, selling price, and NO_PRINTS for the items that have no
// print options. Every other item comes in all the standard prints.
const PRICE_SHEET: [name: string, mrp: number, sellingPrice: number, hasPrints?: false][] = [
  ['Tote Bag', 1000, 750],
  ['Wet Bags', 450, 340, NO_PRINTS],
  ['Sunglasses Pouch', 300, 220],
  ['Activity Bag', 1000, 750],
  ['Duffle Bag', 900, 675],
  ['Kids Backpack Large', 1700, 1280],
  ['Kids Backpack Medium', 1450, 1090],
  ['Toddler Backpack Small', 1150, 860],
  ['Crossbody Bag', 650, 490],
  ['Pencil Pouch', 550, 410],
  ['Medical Pouch', 450, 340],
  ['Dental Kit', 200, 150],
  ['Toiletry Kit', 450, 340],
  ['Shoes Pouch', 500, 375],
  ['Accessories Pouch', 1000, 750],
  ['Multipurpose Pouch', 1000, 750],
  ['Foldable Travel Kit', 900, 675],
  ['On-the-Go Foldable Pouch', 900, 675],
  ['Pack A Week Kit', 2600, 1950],
  ['Packing Cubes', 2500, 1900],
  ['Clear Pouch Large', 400, 300, NO_PRINTS],
  ['Clear Pouch Medium', 200, 150, NO_PRINTS],
  ['Clear Pouch Small', 133, 100, NO_PRINTS],
  ['Mini Backpack Keychain', 133, 100],
];

const slugify = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

const sheetItems: BillingItem[] = PRICE_SHEET.map(([name, mrp, sellingPrice, hasPrints]) => ({
  id: `stall-${slugify(name)}`,
  name,
  mrp: toTen(mrp),
  sellingPrice: toTen(sellingPrice),
  prints: hasPrints === NO_PRINTS ? [] : [...standardPrints],
}));

// Hampers are not on the price sheet: they keep their shop price, less the default discount.
const hamperItem = (hamper: Product, discountPercent: number): BillingItem => {
  const mrp = Math.round(hamper.basePrice / 100);
  return {
    id: hamper.id,
    name: hamper.name,
    mrp,
    sellingPrice: Math.round(mrp * (1 - discountPercent / 100)),
    prints: [...standardPrints],
  };
};

export const billingCatalog = (hamperDiscountPercent: number): BillingItem[] => [
  ...sheetItems,
  ...RAKHI_HAMPERS.filter((h) => h.isActive).map((h) => hamperItem(h, hamperDiscountPercent)),
];
