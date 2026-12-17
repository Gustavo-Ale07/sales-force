import type { OwnerExcludedItem, OwnerOrderLine,OwnerSoldProduct, OwnerStock } from '../owner.js';

/** Synthetic owner-view data: a few products, one of them without stock, one order with an item cut. */
const codes = (products: readonly { readonly code: number }[]) =>
  products
    .map((product) => product.code)
    .sort((a, b) => a - b)
    .slice(0, 6);

export function demoOwnerStock(products: readonly { readonly code: number }[]): OwnerStock[] {
  return codes(products).map((productCode, index) => ({ productCode, onHand: index === 0 ? '0' : `${index * 500}`, reserved: '0' }));
}

export function demoOwnerSoldProducts(products: readonly { readonly code: number }[]): OwnerSoldProduct[] {
  return codes(products).map((productCode, index) => ({ productCode, quantity: '90', value: `${(index + 1) * 1000}.00` }));
}

export function demoOwnerExcludedItems(products: readonly { readonly code: number }[], nowIso: string): OwnerExcludedItem[] {
  return codes(products)
    .slice(0, 1)
    .map((productCode) => ({ documentId: 4_000_001, productCode, invoiceDay: `${nowIso.slice(0, 7)}-01`, quantity: '2', value: '50.00' }));
}

export function demoOwnerOrderLines(products: readonly { readonly code: number }[], nowIso: string): OwnerOrderLine[] {
  const invoiceDay = `${nowIso.slice(0, 7)}-01`;
  return codes(products).map((productCode, index) => ({
    documentId: 4_000_000,
    sequence: index + 1,
    productCode,
    invoiceDay,
    orderedQuantity: '10',
    deliveredQuantity: index === 0 ? '4' : '10',
    unitNet: '25.000000',
    closed: true,
  }));
}
