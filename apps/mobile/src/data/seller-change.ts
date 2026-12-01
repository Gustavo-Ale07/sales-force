import type { CustomerSellerChangeResponse } from "@salesforce/contracts";
import { callApi, type ApiClient } from "./api";

export type SellerChangeBatch = CustomerSellerChangeResponse;

/** Most customers one call may carry (contract limit; same as the site). */
export const SELLER_CHANGE_MAX = 200;

/** Manager/administrator swap of the customer's seller (online only: the ERP confirms, then the Force shows it). */
export interface SellerChangePort {
  change(clientRequestId: string, customerCodes: readonly number[], sellerCode: number): Promise<SellerChangeBatch>;
  get(batchId: string): Promise<SellerChangeBatch>;
  undo(clientRequestId: string, batchId: string, customerCodes?: readonly number[]): Promise<SellerChangeBatch>;
}

export function createSellerChangePort(api: ApiClient): SellerChangePort {
  return {
    change: (clientRequestId, customerCodes, sellerCode) =>
      callApi(() => api.POST("/customers/seller-changes", { body: { clientRequestId, customerCodes: [...customerCodes], sellerCode } })),
    get: (batchId) => callApi(() => api.GET("/customers/seller-changes/{batchId}", { params: { path: { batchId } } })),
    undo: (clientRequestId, batchId, customerCodes) =>
      callApi(() =>
        api.POST("/customers/seller-changes/{batchId}/undo", {
          params: { path: { batchId } },
          body: { clientRequestId, ...(customerCodes === undefined ? {} : { customerCodes: [...customerCodes] }) },
        }),
      ),
  };
}

/** Nothing is waiting for the ERP any more. */
export const isSettled = (batch: SellerChangeBatch): boolean => batch.pending === 0;

/** Some customer in the batch can still be given back to the previous seller. */
export const undoableCodes = (batch: SellerChangeBatch): number[] =>
  batch.kind === "change" ? batch.items.filter((item) => item.state === "sent" && item.undoable).map((item) => item.customerCode) : [];

export interface PollOptions {
  readonly intervalMs?: number;
  readonly maxPolls?: number;
  readonly wait?: (ms: number) => Promise<void>;
  readonly onUpdate?: (batch: SellerChangeBatch) => void;
}

/** Follows the batch until the worker has settled every customer (sent / refused / skipped) or the polls run out. */
export async function followBatch(port: SellerChangePort, first: SellerChangeBatch, options: PollOptions = {}): Promise<SellerChangeBatch> {
  const { intervalMs = 2000, maxPolls = 60, wait = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)), onUpdate } = options;
  let batch = first;
  for (let poll = 0; !isSettled(batch) && poll < maxPolls; poll += 1) {
    await wait(intervalMs);
    batch = await port.get(batch.batchId);
    onUpdate?.(batch);
  }
  return batch;
}
