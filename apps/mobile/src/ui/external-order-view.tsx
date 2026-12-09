import { StyleSheet, Text, View } from "react-native";
import type { OrderDetail } from "@salesforce/contracts";
import { documentKindOfOrder, type DocumentTopRules } from "@salesforce/domain";
import { titleCase } from "../data/display-format";
import { formatBrl } from "../lib/money";
import { erpStageViewOf } from "../offline/erp-stage";
import { orderIdentity } from "../offline/order-number";
import { colors, spacing } from "../theme";
import { ErpStageCard } from "./erp-stage-card";
import { FIT_ONE_LINE } from "./fit-text";
import { formatDateTime } from "./sync-status";

const DASH = "—";
const FREIGHT_TEXT = { CIF: "CIF", FOB: "FOB", SEM_FRETE: "Sem frete" } as const;

/** Money the ERP gave; anything that did not come is a dash (never a catalog price, an estimate or "Sem preço"). */
function erpMoney(value: string | null | undefined): string {
  return value === null || value === undefined ? DASH : (formatBrl(value) ?? value);
}

/** "10.5000" -> "10,5". */
function decimalText(value: string): string {
  return (value.includes(".") ? value.replace(/\.?0+$/, "") : value).replace(".", ",");
}

/** An order read from the server is one born in the ERP: read only, with the ERP's own numbers. */
export function isExternalOrder(order: Pick<OrderDetail, "external"> | null | undefined): boolean {
  return order?.external === true;
}

/**
 * Read-only view of an order born in Sankhya (owner ruling 2026-12-03, priority fix 2026-12-09). Shows what the ERP holds:
 * lines with the ERP's price, discount and IPI, freight, carrier, notes, payment, IPI and the ERP's TOTAL (which can differ from
 * the sum of the lines). Anything the ERP did not give is "—". No input, no catalog price, no estimated IPI, no action.
 */
type ExternalLine = Pick<OrderDetail["items"][number], "lineNo" | "productDescription" | "quantity" | "unit" | "unitListPrice" | "discountPercent" | "estimatedLineTotal"> & { erpIpiAmount?: string | null };

/** What the view reads: the server's detail, or (offline, before any server read) the subset the device holds. */
export type ExternalOrderData = Pick<OrderDetail, "customerName" | "customerCode" | "erpNumber" | "createdAt" | "updatedAt" | "topCode" | "negotiationTypeCode" | "freightType" | "notes" | "sellerCode" | "estimatedTotal"> &
  Partial<Pick<OrderDetail, "erpStage" | "erpDocument" | "topName" | "totals">> & { items: readonly ExternalLine[] };

/**
 * The order as the device holds it, for an order the server said was born in the ERP: no ERP document (freight amount, carrier, IPI)
 * and no per-line ERP total or IPI, so those read "—"; the total is the stored one. Never a local estimate dressed as ERP data.
 */
export function externalOrderFromLocal(
  draft: { customerName: string; customerCode: number; erpNumber: number | null; createdAt: string; updatedAt: string; topCode: number | null; negotiationTypeCode: number | null; freightType: ExternalOrderData["freightType"] | undefined; notes: string | null; sellerCode?: number | null; estimatedTotal: string | null },
  lines: readonly { description: string; unit: string; quantityText: string; discountText: string; price: { state: string; unitPrice?: string } }[],
): ExternalOrderData {
  return {
    customerName: draft.customerName,
    customerCode: draft.customerCode,
    erpNumber: draft.erpNumber,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    topCode: draft.topCode,
    negotiationTypeCode: draft.negotiationTypeCode,
    freightType: draft.freightType ?? null,
    notes: draft.notes,
    sellerCode: draft.sellerCode ?? null,
    estimatedTotal: draft.estimatedTotal ?? "",
    items: lines.map((line, index) => ({
      lineNo: index + 1,
      productDescription: line.description,
      quantity: line.quantityText,
      unit: line.unit,
      unitListPrice: line.price.state !== "none" && typeof line.price.unitPrice === "string" ? line.price.unitPrice : null,
      discountPercent: line.discountText === "" ? "0" : line.discountText,
      estimatedLineTotal: null,
      erpIpiAmount: null,
    })),
  };
}

export function ExternalOrderView({
  order,
  sellerName,
  tops,
  negotiationLabel,
}: {
  order: ExternalOrderData;
  sellerName?: string | null;
  tops?: DocumentTopRules | null;
  /** Payment name resolved from the configuration the device holds; absent = only the code is shown. */
  negotiationLabel?: string | null;
}) {
  const document = order.erpDocument;
  const quotation = documentKindOfOrder(order.topCode, tops ?? null, order.erpStage?.stage) === "quote";
  const read = order.erpStage;
  const stage = erpStageViewOf(read == null ? null : { ...read, checkedAt: read.checkedAt ?? null, readError: read.readError ?? null });
  const seller = sellerName ?? (order.sellerCode === null ? null : `Vendedor ${order.sellerCode}`);
  const payment = negotiationLabel ?? (order.negotiationTypeCode === null ? null : `Código ${order.negotiationTypeCode}`);
  // The ERP's total, even when it differs from the sum of the lines; without the ERP document, only what was stored.
  const total = document?.total ?? order.totals?.estimatedTotal ?? (order.estimatedTotal === "" ? null : order.estimatedTotal) ?? null;
  const freight = order.freightType === null || order.freightType === undefined ? DASH : FREIGHT_TEXT[order.freightType];
  return (
    <View testID="external-order">
      <View style={styles.card}>
        <Text style={styles.customer}>{titleCase(order.customerName)}</Text>
        <Text style={styles.meta}>{`Cliente ${order.customerCode}`}</Text>
        <Text style={styles.meta}>{orderIdentity(order.erpNumber ?? order.erpStage?.nunota ?? null, quotation)}</Text>
        {stage !== null && <ErpStageCard stage={stage} quotation={quotation} />}
        <Text style={styles.meta}>Pedido feito no Sankhya: somente leitura.</Text>
        {seller !== null && <Text style={styles.meta}>{`Representante: ${seller}`}</Text>}
        <Text style={styles.meta}>{`Criado em ${formatDateTime(order.createdAt)}`}</Text>
        <Text style={styles.meta}>{`Última alteração ${formatDateTime(order.updatedAt)}`}</Text>
        <Text style={styles.meta}>{`Operação: ${order.topName ?? (order.topCode === null ? DASH : `Código ${order.topCode}`)}`}</Text>
        <Text style={styles.meta}>{`Pagamento: ${payment ?? DASH}`}</Text>
        <Text style={styles.meta}>{`Frete: ${freight}`}</Text>
        <Text style={styles.meta}>{`Valor do frete: ${erpMoney(document?.freightAmount)}`}</Text>
        <Text style={styles.meta}>{`Transportadora: ${document?.carrierName == null || document.carrierName === "" ? DASH : document.carrierName}`}</Text>
        <Text style={styles.notes}>{`Observações: ${order.notes == null || order.notes === "" ? DASH : order.notes}`}</Text>
      </View>
      <View style={[styles.card, styles.gap]}>
        <Text style={styles.section}>{`Itens (${order.items.length})`}</Text>
        {order.items.map((line) => (
          <View key={line.lineNo} style={styles.item} accessibilityLabel={`Item ${line.productDescription}`}>
            <Text style={styles.itemName}>{line.productDescription}</Text>
            <Text style={styles.meta}>{`Quantidade: ${decimalText(line.quantity)} ${line.unit}`}</Text>
            <Text style={styles.meta}>{`Preço unitário: ${erpMoney(line.unitListPrice)}`}</Text>
            <Text style={styles.meta}>{`Desconto: ${line.discountPercent == null ? DASH : `${decimalText(line.discountPercent)}%`}`}</Text>
            <Text style={styles.meta}>{`IPI: ${erpMoney(line.erpIpiAmount)}`}</Text>
            <Text style={styles.itemTotal} {...FIT_ONE_LINE}>{`Total: ${erpMoney(line.estimatedLineTotal)}`}</Text>
          </View>
        ))}
        <View style={styles.totalLine}>
          <Text style={styles.totalLabel}>IPI</Text>
          <Text style={styles.totalValue} {...FIT_ONE_LINE}>{erpMoney(document?.ipiAmount)}</Text>
        </View>
        <View style={styles.totalLine}>
          <Text style={styles.totalLabel}>Total</Text>
          <Text style={styles.totalValue} {...FIT_ONE_LINE}>{erpMoney(total)}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 8, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.sm },
  gap: { marginTop: spacing.md },
  customer: { fontSize: 20, fontWeight: "800", color: colors.text },
  meta: { fontSize: 13, color: colors.textMuted },
  notes: { fontSize: 14, color: colors.text },
  section: { fontSize: 15, fontWeight: "800", color: colors.navy },
  item: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm, gap: 2 },
  itemName: { fontSize: 15, fontWeight: "600", color: colors.text },
  itemTotal: { flexShrink: 1, fontSize: 14, fontWeight: "700", color: colors.navy },
  totalLine: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
  totalLabel: { fontSize: 15, fontWeight: "700", color: colors.text },
  totalValue: { flexShrink: 1, fontSize: 16, fontWeight: "800", color: colors.navy },
});
