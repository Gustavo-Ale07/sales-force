import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { documentKindOfOrder } from "@salesforce/domain";
import { orderEntryConfigurationQueryOptions } from "./api-queries";
import { useApi } from "./app-context";
import { orderReference } from "./labels";

/** "Pedido nº N" / "Orçamento nº N" for a list row, by the order's current operation. */
export function useOrderReference(): (order: { readonly erpNumber: number | null; readonly topCode?: number | null; readonly erpStage?: { readonly stage: string } | null }) => string {
  const api = useApi();
  const tops = useQuery(orderEntryConfigurationQueryOptions(api)).data?.sales.orderTops;
  return useCallback((order) => orderReference(order, documentKindOfOrder(order.topCode, tops, order.erpStage?.stage)), [tops]);
}
