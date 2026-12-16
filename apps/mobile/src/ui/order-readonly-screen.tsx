import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { documentKindOfOrder, type DocumentTopRules } from "@salesforce/domain";
import type { OrderRepository } from "../data/ports";
import { titleCase } from "../data/display-format";
import { formatBrl } from "../lib/money";
import { erpStageViewOf } from "../offline/erp-stage";
import { orderIdentity } from "../offline/order-number";
import { BackLink } from "./back-link";
import { ErpStageCard } from "./erp-stage-card";
import { ExternalOrderView, isExternalOrder } from "./external-order-view";
import { FIT_ONE_LINE } from "./fit-text";
import { OrderCommissionBlock } from "./management-order-commission";
import { RemoteView } from "./management-parts";
import { saleDetailStyles as styles } from "./sale-detail-screen";
import { formatDateTime } from "./sync-status";
import type { OrderPdfPort } from "../offline/order-pdf";
import { sendOrderPdf } from "../offline/order-send-pdf";
import { SendOrderButton } from "./send-order-button";
import { useRemote } from "./use-remote";

/** How "Enviar para o cliente" reaches the PDF port from a screen that must not know it (the Gestão panel imports nothing that stores). */
export const OrderPdfContext = createContext<OrderPdfPort | undefined>(undefined);

export type OrderReader = Pick<OrderRepository, "get"> & Partial<Pick<OrderRepository, "getEntryConfiguration">>;

const STATUS_TEXT = {
  draft: "Não enviado",
  awaiting_approval: "Aguardando aprovação",
  approved: "Aprovado",
  approval_rejected: "Aprovação recusada",
  queued: "Aguardando envio",
  sent: "Enviado",
  rejected: "Precisa de correção",
  unknown: "Em verificação",
} as const;

const money = (value: string | null): string => (value === null ? "Sem preço" : (formatBrl(value) ?? value));
/** "10.5000" -> "10,5". */
const decimalText = (value: string): string => (value.includes(".") ? value.replace(/\.?0+$/, "") : value).replace(".", ",");

/**
 * An order this device does not hold, read from the server (`GET /orders/{id}`, which authorizes). Read only: no action, nothing
 * stored; it is gone when closed.
 */
export function OrderReadonlyScreen({
  orderId,
  orders,
  sellerName,
  backLabel,
  onBack,
  onUnauthenticated,
  orderPdf: givenPdf,
}: {
  orderId: string;
  orders: OrderReader;
  /** "Enviar para o cliente"; absent = no button. */
  orderPdf?: OrderPdfPort;
  sellerName: string | null;
  backLabel: string;
  onBack: () => void;
  onUnauthenticated: () => void;
}) {
  const contextPdf = useContext(OrderPdfContext);
  const orderPdf = givenPdf ?? contextPdf;
  const load = useCallback(() => orders.get(orderId), [orders, orderId]);
  const remote = useRemote(load, onUnauthenticated);
  const [tops, setTops] = useState<DocumentTopRules | null>(null);
  const [negotiationTypes, setNegotiationTypes] = useState<readonly { code: number; label: string }[]>([]);
  useEffect(() => {
    let alive = true;
    void orders.getEntryConfiguration?.().then(
      (config) => {
        if (!alive) return;
        setTops(config.sales.orderTops);
        setNegotiationTypes(config.sales.negotiationTypes);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [orders]);

  const sendButton =
    orderPdf === undefined ? null : (
      <SendOrderButton
        serverId={orderId}
        send={() => sendOrderPdf({ port: orderPdf, read: orders.get, remoteId: orderId, extras: { tops, negotiationTypes } })}
      />
    );

  return (
    <View style={styles.flex}>
      <View style={styles.bar}>
        <BackLink label={backLabel} onPress={onBack} accessibilityLabel={`Voltar para ${backLabel}`} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <RemoteView remote={remote}>
          {(order) => {
            // Born in the ERP: the ERP's own data, read only, never the catalog view below.
            if (isExternalOrder(order)) {
              return (
                <>
                  <ExternalOrderView order={order} sellerName={sellerName} tops={tops} negotiationLabel={negotiationTypes.find((type) => type.code === order.negotiationTypeCode)?.label ?? null} />
                  {sendButton}
                  <OrderCommissionBlock orderId={orderId} />
                </>
              );
            }
            const quotation = documentKindOfOrder(order.topCode, tops, order.erpStage?.stage) === "quote";
            const read = order.erpStage;
            const stage = erpStageViewOf(read == null ? null : { ...read, checkedAt: read.checkedAt ?? null, readError: read.readError ?? null });
            const seller = sellerName ?? (order.sellerCode === null ? null : `Vendedor ${order.sellerCode}`);
            return (
              <>
                <View style={styles.card}>
                  <Text style={styles.customer}>{titleCase(order.customerName)}</Text>
                  <Text style={styles.meta}>{`Cliente ${order.customerCode}`}</Text>
                  <Text style={styles.meta}>{orderIdentity(order.erpNumber ?? order.erpStage?.nunota ?? null, quotation)}</Text>
                  {stage !== null ? <ErpStageCard stage={stage} quotation={quotation} /> : <Text style={styles.explanation}>{STATUS_TEXT[order.status]}</Text>}
                  {seller !== null && <Text style={styles.meta}>{`Representante: ${seller}`}</Text>}
                  <Text style={styles.meta}>{`Criado em ${formatDateTime(order.createdAt)}`}</Text>
                  {order.topName != null && <Text style={styles.meta}>{`Operação: ${order.topName}`}</Text>}
                  {order.notes !== null && order.notes !== "" && <Text style={styles.notes}>{`Observações: ${order.notes}`}</Text>}
                </View>
                <View style={styles.card}>
                  <Text style={styles.section}>{`Itens (${order.items.length})`}</Text>
                  {order.items.map((line) => (
                    <View key={line.lineNo} style={styles.item} accessibilityLabel={`Item ${line.productDescription}`}>
                      <Text style={styles.itemName}>{line.productDescription}</Text>
                      <Text style={styles.meta}>{`${decimalText(line.quantity)} ${line.unit} × ${money(line.unitListPrice)}${Number(line.discountPercent) > 0 ? ` · desconto ${decimalText(line.discountPercent)}%` : ""}`}</Text>
                      <Text style={styles.itemTotal} {...FIT_ONE_LINE}>{money(line.estimatedLineTotal)}</Text>
                    </View>
                  ))}
                  <View style={styles.totalLine}>
                    <Text style={styles.totalLabel}>Total sem IPI</Text>
                    <Text style={styles.totalValue} {...FIT_ONE_LINE}>{money(order.totals.estimatedTotal)}</Text>
                  </View>
                  {order.ipi !== undefined && (
                    <View style={styles.totalLine}>
                      <Text style={styles.totalLabel}>Total com IPI</Text>
                      <Text style={styles.totalValue} {...FIT_ONE_LINE}>{money(order.ipi.grandTotalEstimated)}</Text>
                    </View>
                  )}
                  {order.totals.isPartial && <Text style={styles.meta}>Valor parcial</Text>}
                </View>
                {sendButton}
                <OrderCommissionBlock orderId={orderId} />
              </>
            );
          }}
        </RemoteView>
      </ScrollView>
    </View>
  );
}
