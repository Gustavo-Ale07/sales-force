import type { ApiSchema } from "@salesforce/contracts/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { callApi } from "./api";
import { useApi } from "./app-context";
import { describeCustomerWriteError } from "./customer-form";

export type SellerChangeBatch = ApiSchema<"CustomerSellerChangeResponse">;
export type SellerChangeItem = ApiSchema<"CustomerSellerChangeItem">;

/** The contract accepts at most this many customers per call. */
export const MAX_SELLER_CHANGE_CUSTOMERS = 200;
export const POLL_MS = 2000;

/** Whether a batch still has customers the worker has not delivered. */
export function batchPending(batch: SellerChangeBatch | undefined): boolean {
  return batch !== undefined && batch.pending > 0;
}

/** Customers that failed or were skipped, with the reason to show per customer. */
export function batchProblems(batch: SellerChangeBatch | undefined): SellerChangeItem[] {
  return (batch?.items ?? []).filter((item) => item.state === "refused" || item.state === "skipped");
}

export function batchUndoable(batch: SellerChangeBatch | undefined): number[] {
  return (batch?.items ?? []).filter((item) => item.undoable).map((item) => item.customerCode);
}

/** Codes selected for a bulk call: unique, in order, capped by the contract. */
export function selectionForCall(codes: Iterable<number>): number[] {
  return [...new Set(codes)].slice(0, MAX_SELLER_CHANGE_CUSTOMERS);
}

const newUuid = () => globalThis.crypto.randomUUID();

function isUnknownOutcome(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  return status === undefined || status === 0 || status >= 500 || status === 429;
}

/**
 * Starts a seller change (one customer or many) or undoes it, then follows the batch until the worker settled every customer.
 * The new seller is shown only after Sankhya confirmed (state `sent`): the lists and the ficha are re-read then.
 */
export function useSellerChange() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [batchId, setBatchId] = useState<string | null>(null);
  const [first, setFirst] = useState<SellerChangeBatch | undefined>(undefined);
  // Kept while the last attempt ended without a definitive answer, so a retry after a lost response is the same request.
  const pendingRequest = useRef<{ key: string; id: string } | null>(null);

  const requestIdFor = (key: string) => {
    if (pendingRequest.current?.key !== key) pendingRequest.current = { key, id: newUuid() };
    return pendingRequest.current.id;
  };

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["customers"] });
  };

  const adopt = (batch: SellerChangeBatch) => {
    pendingRequest.current = null;
    setBatchId(batch.batchId);
    setFirst(batch);
    if (batch.pending === 0) refresh();
  };

  const start = useMutation({
    mutationFn: (input: { customerCodes: number[]; sellerCode: number }) =>
      callApi(() =>
        api.POST("/customers/seller-changes", {
          body: { clientRequestId: requestIdFor(`change:${input.sellerCode}:${input.customerCodes.join(",")}`), ...input },
        }),
      ),
    onSuccess: adopt,
    onError: (error) => {
      if (!isUnknownOutcome(error)) pendingRequest.current = null;
    },
  });

  const status = useQuery({
    queryKey: ["customers", "seller-change", batchId],
    enabled: batchId !== null,
    initialData: first,
    queryFn: async () => {
      const batch = await callApi(() => api.GET("/customers/seller-changes/{batchId}", { params: { path: { batchId: batchId as string } } }));
      if (batch.pending === 0) refresh();
      return batch;
    },
    refetchInterval: (query) => (batchPending(query.state.data) ? POLL_MS : false),
  });

  const undo = useMutation({
    mutationFn: (customerCodes?: number[]) =>
      callApi(() =>
        api.POST("/customers/seller-changes/{batchId}/undo", {
          params: { path: { batchId: batchId as string } },
          body: { clientRequestId: requestIdFor(`undo:${batchId}:${(customerCodes ?? []).join(",")}`), ...(customerCodes === undefined ? {} : { customerCodes }) },
        }),
      ),
    onSuccess: adopt,
    onError: (error) => {
      if (!isUnknownOutcome(error)) pendingRequest.current = null;
    },
  });

  const error = start.error ?? undo.error;
  return {
    batch: status.data ?? first,
    start,
    undo,
    busy: start.isPending || undo.isPending,
    failure: error ? describeCustomerWriteError(error, "Não foi possível trocar o vendedor") : null,
    reset: () => {
      setBatchId(null);
      setFirst(undefined);
      start.reset();
      undo.reset();
    },
  };
}
