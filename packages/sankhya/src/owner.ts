/** Reads behind the owner view ("Visão do dono"). Read-only; no cost or margin. */

/** Own stock of one product, summed over companies and locations. */
export interface OwnerStock {
  readonly productCode: number;
  readonly onHand: string;
  readonly reserved: string;
}

/** Quantity and item value invoiced of one product in the last 90 days. */
export interface OwnerSoldProduct {
  readonly productCode: number;
  readonly quantity: string;
  readonly value: string;
}

/** One item of an order that has been invoiced. */
export interface OwnerOrderLine {
  /** The order's NUNOTA. */
  readonly documentId: number;
  readonly sequence: number;
  readonly productCode: number;
  /** `YYYY-MM-DD` of the first released invoice of the order. */
  readonly invoiceDay: string;
  readonly orderedQuantity: string;
  /** Attended by released invoices. */
  readonly deliveredQuantity: string;
  /** Net value per unit after discount, without IPI. */
  readonly unitNet: string;
  /** The order has no pending balance. */
  readonly closed: boolean;
}

/** A product taken off an order that was later invoiced (its last removal from that order). */
export interface OwnerExcludedItem {
  /** The order's NUNOTA. */
  readonly documentId: number;
  readonly productCode: number;
  /** `YYYY-MM-DD` of the first released invoice of the order. */
  readonly invoiceDay: string;
  readonly quantity: string;
  /** Item value after discount, without IPI. */
  readonly value: string;
}

export const OWNER_SOLD_WINDOW_DAYS = 90;
/** The card reads the last closed month: that one and the month in progress. */
export const OWNER_ORDER_WINDOW_MONTHS = 2;
