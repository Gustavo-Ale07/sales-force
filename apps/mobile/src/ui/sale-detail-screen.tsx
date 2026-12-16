import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { DraftRecord } from "@salesforce/mobile-db";
import type { OrderDetail } from "@salesforce/contracts";
import { isIpiFreeTopRules } from "@salesforce/domain";
import type { ConnectivityState } from "../connectivity/connectivity";
import { minimumOrderOf, minimumRefusalOf, minimumWarningOf, placeOfCustomer } from "../data/minimum-order";
import { askMinimum } from "./ask-minimum";
import { DISCOUNT_ABOVE_LIMIT_MESSAGE, lineAmountsOf, linesAboveLimit, previewDraft, type EditorLine } from "../data/order-draft";
import { describeConvertFailure, topLabel } from "../data/order-header";
import { newClientRequestId } from "../lib/uuid";
import { datasetIdentityOf } from "../offline/reference-source";
import { SearchSelectField } from "./search-field";
import type { CustomerRepository, OrderEntryConfiguration, OrderRepository } from "../data/ports";
import { formatBrl } from "../lib/money";
import type { LocalOrdersPort } from "../offline/local-orders";
import { erpNumberOfDraft, isQuotationDraft, orderIdentity } from "../offline/order-number";
import { shareOrderPdf, type OrderPdfExtras, type OrderPdfPort } from "../offline/order-pdf";
import { saleValue } from "../offline/sales";
import { sendOrderPdf } from "../offline/order-send-pdf";
import { SendOrderButton } from "./send-order-button";
import { ORDER_DETAIL_REFRESH_MS, useForeground, useInterval, type LiveOrdersPort } from "../offline/live-orders";
import { approvalViewOf, type ApprovalView, type DiscountAuthorityMode } from "../offline/approval-status";
import { releaseViewOf, type ReleaseTone } from "../offline/release-status";

function releaseToneColor(tone: ReleaseTone): string {
  if (tone === "success") return colors.ok;
  if (tone === "danger") return colors.red;
  if (tone === "info") return colors.navy;
  if (tone === "neutral") return colors.textMuted;
  return colors.warning;
}

import { colors, spacing } from "../theme";
import { BackLink } from "./back-link";
import { ExternalOrderView, externalOrderFromLocal, isExternalOrder, type ExternalOrderData } from "./external-order-view";
import { Icon } from "./icons";
import { codeOfHeldMessage } from "../data/error-catalog";
import { activeStageView, isCustomerUnavailable, isProductBlocked, isResendUnconfirmed, saleActions, saleActionableExplanation } from "../offline/sales-status";
import { OrderTotals } from "./cart-view";
import { ErpStageCard } from "./erp-stage-card";
import { useAppModal } from "./app-modal";
import { deleteSale } from "./delete-sale";
import { useErrorPopup } from "./use-error-popup";
import { CustomerOrderSeal, SaleBadgeView, describeSaleValue } from "./sale-parts";
import { formatDateTime } from "./sync-status";
import { titleCase } from "../data/display-format";
import { FIT_ONE_LINE } from "./fit-text";
import { OrderCommissionBlock } from "./management-order-commission";

export interface SaleDetailScreenProps {
  readonly localId: string;
  readonly localOrders: LocalOrdersPort;
  readonly connectivity: ConnectivityState;
  /** Online read of the server's order, to show the discount approval state read-only (M-14). Optional: without it the card is simply absent. */
  readonly orders?: Pick<OrderRepository, "get"> & Partial<Pick<OrderRepository, "getEntryConfiguration" | "listCarriers" | "convert" | "remove">>;
  /** Local customer cache: the registry data (address, phone, e-mail) the PDF prints. Absent = those lines print as a dash. */
  readonly customers?: Pick<CustomerRepository, "cached">;
  /** Share-sheet PDF (PLAC template, from the local data, works offline). Absent = no button. */
  readonly orderPdf?: OrderPdfPort;
  readonly onBack: () => void;
  /** Name of the screen "back" returns to. Default "Vendas". */
  readonly backLabel?: string;
  /** Something changed locally (deleted, resolved, price accepted): the list must reload. */
  readonly onChanged: () => void;
  readonly onContinue: (localId: string) => void;
  /** Only the seller role is limited by the discount ceiling: above it the order is corrected before it can be sent. */
  readonly enforceDiscountLimit?: boolean;
  readonly onDuplicate: (localId: string) => void;
  /** "Editar" on an order already sent (EDIT-1): opens the editor on the server order (online only). */
  readonly onEdit?: (orderId: string) => void;
  readonly onSyncNow: () => void;
  /** RT-1: follows Sankhya while this screen is open (every 15 s asks the server to re-read the order and reads it back). Absent = no polling. */
  readonly live?: LiveOrdersPort;
  /** `false` while another screen (the editor) is on top: nothing runs and nothing is announced. Default true. */
  readonly active?: boolean;
  /** Counts background updates that changed local data (a ping, the list read): the screen re-reads the order. */
  readonly revision?: number;
}

interface Loaded {
  readonly draft: DraftRecord;
  readonly lines: readonly EditorLine[];
}

const FREIGHT_TEXT = { CIF: "CIF", FOB: "FOB", SEM_FRETE: "Sem frete" } as const;

function priceText(value: string | null): string {
  return value === null ? "Sem preço" : (formatBrl(value) ?? value);
}

function money(value: string | null): string {
  return value === null ? "Sem preço" : (formatBrl(value) ?? value);
}

/**
 * Registry data and carrier names for the PDF, read from the local mirror (works offline). Every failure leaves the extras out:
 * the PDF then prints dashes, never invented data.
 */
async function pdfRegistryExtras(
  customerCode: number,
  customers: Pick<CustomerRepository, "cached"> | undefined,
  orders: SaleDetailScreenProps["orders"],
): Promise<Pick<OrderPdfExtras, "carriers" | "customerRegistry" | "customerDefaultCarrierName">> {
  const extras: { carriers?: readonly { code: number; name: string }[]; customerRegistry?: NonNullable<OrderPdfExtras["customerRegistry"]>; customerDefaultCarrierName?: string | null } = {};
  try {
    if (orders?.listCarriers !== undefined) extras.carriers = await orders.listCarriers();
  } catch {
    /* carriers are optional */
  }
  try {
    const customer = customers?.cached === undefined ? null : await customers.cached(customerCode);
    // Fields added to the contract after the generated types: read tolerantly.
    const extra = customer as (typeof customer & { registry?: NonNullable<OrderPdfExtras["customerRegistry"]>; defaultCarrierCode?: string | null }) | null;
    if (extra?.registry !== undefined) extras.customerRegistry = extra.registry;
    const defaultCode = extra?.defaultCarrierCode ?? null;
    if (defaultCode !== null) extras.customerDefaultCarrierName = extras.carriers?.find((carrier) => String(carrier.code) === defaultCode)?.name ?? null;
  } catch {
    /* the local cache is optional */
  }
  return extras;
}

/** Read-only view of one sale, with only the actions that are safe for its state. Explains what each state means in plain words. */
export function SaleDetailScreen({ localId, localOrders, connectivity, orders, customers, orderPdf, onBack, onChanged, onContinue, onDuplicate, onEdit, onSyncNow, live, active = true, revision = 0, backLabel = "Vendas", enforceDiscountLimit = true }: SaleDetailScreenProps) {
  const modal = useAppModal();
  const errors = useErrorPopup();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [missing, setMissing] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [refusedCodes, setRefusedCodes] = useState<readonly number[]>([]);
  const [sharing, setSharing] = useState(false);
  const offline = connectivity === "offline";
  const foreground = useForeground();
  // The order was deleted in Sankhya while its screen was open: say so once and go back to the list.
  const wasLoaded = useRef(false);
  const leaving = useRef(false);
  // Kept for the deletion notice, which can fire when the record is already gone from the device.
  const wasQuotation = useRef(false);
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  });
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) setReloads((n) => n + 1);
    wasActive.current = active;
  }, [active]);
  const orderGone = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    modal.show(
      wasQuotation.current
        ? { variant: "info", title: "Orçamento excluído", message: "Este orçamento foi excluído no Sankhya." }
        : { variant: "info", title: "Pedido excluído", message: "Este pedido foi excluído no Sankhya." },
    );
    onChanged();
    onBack();
  }, [modal, onChanged, onBack]);

  useEffect(() => {
    let current = true;
    localOrders
      .open(localId)
      .then((found) => {
        if (!current) return;
        if (found === null) {
          // Dropped from this device after having been shown: the server no longer has it (never after a local delete, which leaves first).
          if (wasLoaded.current) {
            // Under the editor nothing is announced; the return to this screen re-reads (below).
            if (activeRef.current) orderGone();
          } else setMissing(true);
        } else {
          wasLoaded.current = true;
          setLoaded({ draft: found.draft, lines: found.lines });
        }
      })
      // A failed re-read keeps what is on screen; only a first read that fails shows "not on this device".
      .catch(() => current && !wasLoaded.current && setMissing(true));
    return () => {
      current = false;
    };
    // `orderGone` is stable enough: it only reads refs and the latest callbacks at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localOrders, localId, reloads, revision]);

  const [fetched, setFetched] = useState<{ readonly remoteId: string; readonly view: ApprovalView | null; readonly topCode: number | null; readonly topName: string | null; readonly negotiationTypeCode: number | null; readonly updatedAt: string | null; readonly canEdit: boolean; readonly version: number; readonly external: OrderDetail | null; readonly convertTargets: readonly { readonly code: number; readonly name: string }[] } | null>(null);
  // The TOPs come from the configuration the device already holds, so the quotation label works offline.
  const [tops, setTops] = useState<OrderEntryConfiguration["sales"]["orderTops"] | null>(null);
  const [negotiationTypes, setNegotiationTypes] = useState<OrderEntryConfiguration["sales"]["negotiationTypes"] | null>(null);
  useEffect(() => {
    if (orders?.getEntryConfiguration === undefined) return;
    let current = true;
    orders
      .getEntryConfiguration()
      .then((config) => {
        if (!current) return;
        setTops(config.sales.orderTops);
        setNegotiationTypes(config.sales.negotiationTypes);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [orders]);
  const [duplicating, setDuplicating] = useState(false);
  const convertRequest = useRef<{ key: string; id: string } | null>(null);
  const remoteId = loaded?.draft.remoteId ?? null;
  useEffect(() => {
    if (orders === undefined || remoteId === null || offline) return;
    let current = true;
    // When the installation releases discounts in Sankhya (`erp`) there is no approval to show; an unreadable configuration keeps the default.
    const mode: Promise<DiscountAuthorityMode> =
      orders.getEntryConfiguration === undefined
        ? Promise.resolve("force")
        : orders.getEntryConfiguration().then((config) => config.sales.discountAuthorityMode, () => "force" as const);
    Promise.all([orders.get(remoteId), mode])
      .then(([order, authority]) => current && setFetched({ remoteId, view: approvalViewOf(order, authority), topCode: order.topCode, topName: order.topName ?? null, negotiationTypeCode: order.negotiationTypeCode ?? null, updatedAt: order.updatedAt ?? null, canEdit: order.canEdit === true, version: order.version, external: isExternalOrder(order) ? order : null, convertTargets: order.canConvert === true ? (order.convertTargets ?? []) : [] }))
      // The state is a courtesy read: when it fails the card is just absent, the local view is unaffected. A 404 means the order no longer exists (deleted in Sankhya).
      .catch((error: unknown) => {
        if (current && (error as { status?: number } | null)?.status === 404 && activeRef.current) orderGone();
      });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, remoteId, offline, reloads, revision]);

  // RT-1: while this screen is open, in the foreground and online, every 15 s the server re-reads the order from Sankhya and the screen
  // reads it back (stage, timeline, buttons). Stops with the screen, in the background, offline and under the editor. Offline stays silent.
  useInterval(
    async (alive) => {
      if (live === undefined || loaded?.draft.remoteId == null) return;
      await live.refreshOrder(localId);
      if (alive()) setReloads((n) => n + 1);
    },
    ORDER_DETAIL_REFRESH_MS,
    live !== undefined && active && foreground && !offline && remoteId !== null,
  );
  const approval = fetched !== null && fetched.remoteId === remoteId && !offline ? fetched.view : null;
  // The server decides (`canEdit`); the last read stays valid for showing the button offline, where the action itself says "Sem conexão".
  const canEdit = fetched !== null && fetched.remoteId === remoteId && fetched.canEdit;
  // The server's TOP wins when it was read just now; otherwise what this device stored.
  const effectiveTop = fetched !== null && fetched.remoteId === remoteId && !offline ? fetched.topCode : (loaded?.draft.topCode ?? null);
  const effectiveTopName = fetched !== null && fetched.remoteId === remoteId && !offline && fetched.topCode === effectiveTop ? fetched.topName : null;
  const quotationNow = loaded !== null && isQuotationDraft(loaded.draft, tops, effectiveTop);
  useEffect(() => {
    wasQuotation.current = quotationNow;
  }, [quotationNow]);
  // Only the server says an order can be turned into a sale (`canConvert`); the last read keeps the button while offline, where the action says "Sem conexão".
  const convertTargets = fetched !== null && fetched.remoteId === remoteId ? fetched.convertTargets : [];

  const act = useCallback(
    async (work: () => Promise<void>, failure = "Tente novamente quando houver conexão.") => {
      try {
        await work();
      } catch (error) {
        errors.report(error, { retry: () => void act(work, failure) }, { title: "Não foi possível concluir" });
      }
      onChanged();
      setReloads((n) => n + 1);
    },
    [onChanged, errors],
  );

  /** "Confirmar" / "Tentar de novo": asks for the send, delivers it now and shows the outcome like the wizard does. Never creates a second note: the order id is the origin. */
  const [confirming, setConfirming] = useState(false);
  const confirmingRef = useRef(false);
  const tryConfirm = useCallback(async (minimumAccepted = false) => {
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirming(true);
    try {
      const opened = enforceDiscountLimit ? await localOrders.open(localId) : null;
      if (opened !== null && linesAboveLimit(opened.lines).length > 0) {
        modal.show({ variant: "info", title: DISCOUNT_ABOVE_LIMIT_MESSAGE, buttons: [{ label: "Editar pedido", role: "primary", onPress: () => onContinue(localId) }, { label: "Fechar", role: "cancel" }] });
        return;
      }
      // Minimum order (sellers): a block leads to the editor; a warning is confirmed before the send.
      if (enforceDiscountLimit && !minimumAccepted) {
        const current = await localOrders.open(localId);
        const sales = (await orders?.getEntryConfiguration?.().catch(() => null))?.sales ?? null;
        const found = current === null ? null : minimumOrderOf({ lines: current.lines, topCode: current.draft.topCode ?? null, negotiationTypeCode: current.draft.negotiationTypeCode, sales, cached: (await localOrders.minimumOrderRules?.()) ?? null, place: await placeOfCustomer(customers, current.draft.customerCode) });
        if (found !== null) {
          modal.show({
            variant: found.action === "block" ? "info" : "confirm",
            title: found.message,
            buttons: [
              found.action === "block"
                ? { label: "Editar pedido", role: "primary", onPress: () => onContinue(localId) }
                : { label: "Seguir assim mesmo", role: "primary", onPress: () => void tryConfirm(true) },
              { label: "Fechar", role: "cancel" },
            ],
          });
          return;
        }
      }
      await localOrders.requestSend(localId);
      const outcome = (await localOrders.confirm?.(localId)) ?? { kind: "queued" as const };
      if (outcome.kind === "queued") {
        if (outcome.reason === "sankhya_unavailable") {
          errors.reportCode("sankhya_unavailable", { retry: () => void tryConfirm() }, undefined, { message: "O pedido ficou salvo neste aparelho e será enviado assim que o Sankhya voltar." });
        } else {
          modal.show({ variant: "info", title: "Enviando ao Sankhya", message: "O pedido ficou salvo neste aparelho e será enviado em instantes.", buttons: [{ label: "Ok", role: "primary" }] });
        }
      } else if (outcome.kind === "refused") {
        const code = outcome.code ?? codeOfHeldMessage(outcome.message) ?? "validation_failed";
        errors.reportCode(code, { change_customer: () => onContinue(localId), remove_item: () => onContinue(localId), edit_items: () => onContinue(localId), edit_header: () => onContinue(localId) }, outcome.message ?? undefined, ["validation_failed", "header_not_eligible", "send_refused"].includes(code) && outcome.message !== null ? { message: outcome.message } : undefined);
      }
    } catch (error) {
      errors.report(error, { retry: () => void tryConfirm() }, { title: "Não foi possível concluir" });
    } finally {
      confirmingRef.current = false;
      setConfirming(false);
      onChanged();
      setReloads((n) => n + 1);
    }
  }, [localOrders, localId, orders, errors, modal, onChanged, onContinue, enforceDiscountLimit, customers]);

  // A held order (customer or product no longer sellable) says so once when opened, with the way out.
  const heldCode = loaded === null || !(isCustomerUnavailable(loaded.draft) || isProductBlocked(loaded.draft)) ? null : codeOfHeldMessage(loaded.draft.lastError);
  const heldKey = heldCode === null ? null : `${localId}:${heldCode}`;
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (heldCode === null || heldKey === announced.current) return;
    announced.current = heldKey;
    errors.reportCode(heldCode, { change_customer: () => onContinue(localId) }, loaded?.draft.lastError ?? undefined);
    // Announce once per order and cause, not on every reload of the same state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldKey]);

  // The last stage read from Sankhya failed to refresh: say so once per failure with a retry that runs a sync (the last stage stays on screen).
  const stage = loaded === null ? null : activeStageView(loaded.draft);
  const stageErrorKey = stage === null || stage.readErrorCode === null ? null : `${localId}:${stage.readErrorCode}:${stage.asOf}`;
  const announcedStageError = useRef<string | null>(null);
  useEffect(() => {
    if (stage === null || stage.readErrorCode === null || stageErrorKey === announcedStageError.current) return;
    announcedStageError.current = stageErrorKey;
    errors.reportCode(stage.readErrorCode, { retry: onSyncNow });
    // Announce once per order, cause and last confirmation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageErrorKey]);

  if (missing) {
    return (
      <View style={styles.center}>
        <Text style={styles.message}>Esta venda não está mais neste aparelho.</Text>
        <Pressable style={styles.secondary} onPress={onBack} accessibilityRole="button" accessibilityLabel="Voltar para Vendas">
          <Text style={styles.secondaryText}>Voltar para Vendas</Text>
        </Pressable>
      </View>
    );
  }
  if (loaded === null) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.navy} accessibilityLabel="Carregando venda" />
        <Text style={styles.message}>Carregando venda...</Text>
      </View>
    );
  }

  const { draft, lines } = loaded;
  // Born in the ERP (the server says so): only the ERP's data, read only. Never the editor, price review, confirm, delete or resend.
  // Offline, or while the first server read is in flight, the flag the device holds (from the server's list) decides: what the device
  // has with "—" for the rest. A read that came back and says "not external" wins over the stored flag.
  const serverRead = fetched !== null && fetched.remoteId === remoteId;
  const externalOrder: ExternalOrderData | null = serverRead
    ? fetched.external
    : draft.external === true
      ? externalOrderFromLocal({ ...draft, erpNumber: erpNumberOfDraft(draft), freightType: draft.freightType ?? undefined }, lines)
      : null;
  if (externalOrder !== null) {
    const negotiationLabel = negotiationTypes?.find((type) => type.code === externalOrder.negotiationTypeCode)?.label ?? null;
    return (
      <View style={styles.flex}>
        <View style={styles.bar}>
          <BackLink label={backLabel} onPress={onBack} accessibilityLabel={`Voltar para ${backLabel}`} />
        </View>
        <ScrollView contentContainerStyle={styles.content}>
          <ExternalOrderView order={externalOrder} tops={tops} negotiationLabel={negotiationLabel} />
          {orderPdf !== undefined && (
            <SendOrderButton
              serverId={draft.status === "synced" ? draft.remoteId : null}
              send={async () =>
                sendOrderPdf({
                  port: orderPdf,
                  ...(orders === undefined || offline ? {} : { read: orders.get }),
                  remoteId: draft.remoteId,
                  extras: { tops, ...(negotiationTypes === null ? {} : { negotiationTypes }), ...(await pdfRegistryExtras(draft.customerCode, customers, orders)) },
                })
              }
            />
          )}
          {draft.remoteId !== null && <OrderCommissionBlock orderId={draft.remoteId} stamp={externalOrder.updatedAt} offline={offline} />}
        </ScrollView>
      </View>
    );
  }
  // `enforceDiscountLimit` is the seller role.
  const actions = saleActions(draft, { seller: enforceDiscountLimit });
  const unconfirmed = isResendUnconfirmed(draft);
  const ipiFree = isIpiFreeTopRules(tops?.rules, effectiveTop);
  const preview = previewDraft(lines, { ipiFree });
  const value = saleValue(draft, lines, ipiFree);
  const isQuotationView = quotationNow;
  const noun = isQuotationView ? "orçamento" : "pedido";
  // The header just read from the server (it follows Sankhya) wins over what the device stored.
  const fresh = fetched !== null && fetched.remoteId === remoteId && !offline && draft.status === "synced" ? fetched : null;
  const negotiationTypeCode = fresh?.negotiationTypeCode ?? draft.negotiationTypeCode;
  const updatedAt = fresh?.updatedAt ?? draft.updatedAt;

  async function sharePdf() {
    if (orderPdf === undefined || sharing) return;
    setSharing(true);
    const registryExtras = await pdfRegistryExtras(draft.customerCode, customers, orders);
    const result = await shareOrderPdf(orderPdf, draft, lines, { kind: isQuotationView ? "quote" : "order", ipiFree, ...(negotiationTypes === null ? {} : { negotiationTypes }), ...registryExtras });
    setSharing(false);
    if (!result.ok) {
      if (result.reason === "empty") modal.show({ variant: "error", title: "PDF não gerado", message: "Este pedido não tem itens." });
      else if (result.reason === "customer_unavailable") errors.reportCode("customer_unavailable", { change_customer: () => onContinue(draft.localId) }, undefined, { title: "PDF não gerado" });
      else errors.reportCode("pdf_failed", { retry: () => void sharePdf() });
    }
  }

  const sendToCustomer = async () => {
    if (orderPdf === undefined) return { ok: false as const, reason: "failed" as const };
    return sendOrderPdf({
      port: orderPdf,
      ...(orders === undefined || offline ? {} : { read: orders.get }),
      remoteId: draft.remoteId,
      local: { draft, lines },
      extras: { tops, ipiFree, ...(negotiationTypes === null ? {} : { negotiationTypes }), ...(await pdfRegistryExtras(draft.customerCode, customers, orders)) },
    });
  };

  const negotiationLabel = negotiationTypes?.find((type) => type.code === negotiationTypeCode)?.label;
  const release = releaseViewOf(draft.serverSnapshot);
  const canConvert = draft.remoteId !== null && convertTargets.length > 0 && orders?.convert !== undefined;

  function askConvert(open: () => void) {
    if (offline) {
      modal.show({ variant: "error", title: "Sem conexão", message: "Conecte-se à internet para transformar o orçamento em pedido." });
      return;
    }
    open();
  }

  async function convertQuote(topCode: number, belowMinimumAccepted = false) {
    if (duplicating || orders?.convert === undefined || draft.remoteId === null || fetched === null) return;
    setDuplicating(true);
    try {
      let expectedDataset = draft.dataset === null ? null : { environment: draft.dataset.environment, datasetId: draft.dataset.datasetId };
      if (orders.getEntryConfiguration !== undefined) {
        const current = datasetIdentityOf(await orders.getEntryConfiguration().catch(() => null));
        if (current !== null) expectedDataset = { environment: current.environment, datasetId: current.datasetId };
      }
      if (expectedDataset === null) {
        modal.show({ variant: "error", title: "Não foi possível transformar em pedido", message: "Os dados do servidor mudaram. Atualize o aplicativo e tente novamente." });
        return;
      }
      const key = `${draft.remoteId}:${fetched.version}:${topCode}`;
      if (convertRequest.current?.key !== key) convertRequest.current = { key, id: newClientRequestId() };
      const converted = await orders.convert(draft.remoteId, { clientRequestId: convertRequest.current.id, expectedVersion: fetched.version, expectedDataset, topCode, belowMinimumAccepted });
      convertRequest.current = null;
      // Best-effort: the conversion was accepted; a failed local note is corrected by the next read.
      await localOrders.noteReplacement?.(converted).catch(() => undefined);
      onChanged();
      setReloads((n) => n + 1);
    } catch (error) {
      const failure = describeConvertFailure(error);
      const status = (error as { status?: number }).status;
      if (typeof status === "number" && status >= 400 && status < 500 && status !== 429) convertRequest.current = null;
      const warning = minimumWarningOf(error);
      const refusal = minimumRefusalOf(error);
      // "Avisar": the server created nothing and asks; converting again carries the seller's confirmation.
      if (warning !== null) void askMinimum(modal, { action: "warn", message: warning }).then((ok) => (ok ? convertQuote(topCode, true) : undefined));
      else if (refusal !== null) modal.show({ variant: "error", title: "Pedido mínimo", message: refusal });
      else modal.show({ variant: "error", title: failure.title, message: failure.message });
    } finally {
      setDuplicating(false);
    }
  }

  function editSent() {
    if (offline) {
      modal.show({ variant: "error", title: "Sem conexão", message: "Conecte-se à internet para editar o pedido." });
      return;
    }
    if (draft.remoteId !== null) onEdit?.(draft.remoteId);
  }

  function confirmDelete() {
    void (async () => {
      const gone = await deleteSale({ draft, localOrders, orders, offline, modal, noun, onDeleting: () => void (leaving.current = true) });
      if (!gone) {
        leaving.current = false;
        onChanged();
        setReloads((n) => n + 1);
        return;
      }
      onChanged();
      onBack();
    })();
  }

  return (
    <View style={styles.flex}>
      <View style={styles.bar}>
        <BackLink label={backLabel} onPress={onBack} accessibilityLabel={`Voltar para ${backLabel}`} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text style={styles.customer}>{titleCase(draft.customerName)}</Text>
          <Text style={styles.meta}>{`Cliente ${draft.customerCode}`}</Text>
          <View style={styles.statusLine}>
            <SaleBadgeView status={draft.status} remoteId={draft.remoteId} lastError={draft.lastError} sendState={draft.sendState} sendCode={draft.sendCode} erpStage={draft.erpStage} />
            <CustomerOrderSeal draft={draft} />
            <Text style={styles.meta}>{orderIdentity(erpNumberOfDraft(draft), isQuotationView)}</Text>
          </View>
          {stage !== null ? <ErpStageCard stage={stage} quotation={isQuotationView} /> : saleActionableExplanation(draft) !== null && <Text style={styles.explanation}>{saleActionableExplanation(draft)}</Text>}
          {release !== null && (
            <View accessibilityLabel="Liberação no Sankhya">
              <Text style={[styles.releaseLabel, { color: releaseToneColor(release.tone) }]}>{release.label}</Text>
              <Text style={styles.meta}>{release.message}</Text>
              {release.events.map((line) => (
                <Text key={line} style={styles.meta}>{line}</Text>
              ))}
            </View>
          )}
          <Text style={styles.meta}>{`Criado em ${formatDateTime(draft.createdAt)}`}</Text>
          <Text style={styles.meta}>{`Última alteração ${formatDateTime(updatedAt)}`}</Text>
          {effectiveTop !== null && (
            <Text style={styles.meta} accessibilityLabel="Operação do pedido">
              {`Operação: ${topLabel(effectiveTop, tops, effectiveTopName)}`}
            </Text>
          )}
          {negotiationTypeCode !== null && <Text style={styles.meta}>{negotiationLabel === undefined ? `Negociação (código): ${negotiationTypeCode}` : `Negociação: ${negotiationLabel}`}</Text>}
          {draft.freightType !== null && <Text style={styles.meta}>{`Frete: ${FREIGHT_TEXT[draft.freightType]}`}</Text>}
          {draft.notes !== null && draft.notes !== "" && <Text style={styles.notes}>{`Observações: ${draft.notes}`}</Text>}
        </View>

        {approval !== null && (
          <View style={approval.tone === "danger" ? styles.alert : styles.card} accessibilityLabel="Aprovação do desconto">
            <Text style={styles.alertTitle}>{approval.title}</Text>
            {approval.lines.map((line) => (
              <Text key={line} style={styles.alertLine}>
                {line}
              </Text>
            ))}
          </View>
        )}

        {draft.priceReview !== null && draft.priceReview.length > 0 && (
          <View style={styles.alert}>
            <Text style={styles.alertTitle}>Preços alterados desde a última atualização</Text>
            {draft.priceReview.map((entry) => (
              <View key={entry.productCode} style={styles.priceChange}>
                <Text style={styles.alertLine}>{`${entry.description}: ${priceText(entry.cachedUnitPrice)}`}</Text>
                <Icon name="arrow" color={colors.text} size={16} />
                <Text style={styles.alertLine}>{priceText(entry.serverUnitPrice)}</Text>
                <Pressable
                  style={styles.secondary}
                  onPress={() => setRefusedCodes((current) => (current.includes(entry.productCode) ? current.filter((code) => code !== entry.productCode) : [...current, entry.productCode]))}
                  accessibilityRole="button"
                  accessibilityState={{ selected: refusedCodes.includes(entry.productCode) }}
                  accessibilityLabel={`${refusedCodes.includes(entry.productCode) ? "Manter" : "Recusar"} ${entry.description}`}
                >
                  <Text style={styles.secondaryText}>{refusedCodes.includes(entry.productCode) ? "Manter" : "Recusar"}</Text>
                </Pressable>
              </View>
            ))}
            <Pressable style={styles.primary} onPress={() => void act(() => localOrders.acknowledgePriceReview(draft.localId, refusedCodes))} accessibilityRole="button" accessibilityLabel="Aceitar novos preços">
              <Text style={styles.primaryText}>Aceitar novos preços</Text>
            </Pressable>
          </View>
        )}

        {draft.status === "conflict" && (
          <View style={styles.alert}>
            <Text style={styles.alertTitle}>Este pedido foi alterado em outro lugar. Nada foi sobrescrito.</Text>
            {offline && <Text style={styles.alertLine}>Conecte-se à internet para escolher qual versão manter.</Text>}
            <View style={styles.row}>
              <Pressable
                style={[styles.primary, offline && styles.off]}
                disabled={offline}
                onPress={() => void act(() => localOrders.resolveConflict(draft.localId, "keep_local"))}
                accessibilityRole="button"
                accessibilityLabel="Manter minha versão"
                accessibilityState={{ disabled: offline }}
              >
                <Text style={styles.primaryText}>Manter minha versão</Text>
              </Pressable>
              <Pressable
                style={[styles.secondary, offline && styles.off]}
                disabled={offline}
                onPress={() => void act(() => localOrders.resolveConflict(draft.localId, "use_server"))}
                accessibilityRole="button"
                accessibilityLabel="Usar a versão do servidor"
                accessibilityState={{ disabled: offline }}
              >
                <Text style={styles.secondaryText}>Usar a do servidor</Text>
              </Pressable>
            </View>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.section}>{`Itens (${lines.length})`}</Text>
          {lines.map((line, index) => {
            const linePreview = preview.lines[index];
            const amounts = linePreview === undefined ? null : lineAmountsOf(linePreview);
            const price = line.price.state === "none" ? null : line.price.unitPrice;
            return (
              <View key={line.key} style={styles.item} accessibilityLabel={`Item ${line.description}`}>
                <Text style={styles.itemName}>{line.description}</Text>
                <Text style={styles.meta}>{`${line.quantityText} ${line.unit} × ${money(price)}${line.discountText !== "" && line.discountText !== "0" ? ` · desconto ${line.discountText}%` : ""}`}</Text>
                <Text style={styles.itemTotal} {...FIT_ONE_LINE}>{money(amounts?.lineTotal ?? null)}</Text>
              </View>
            );
          })}
          {lines.length > 0 ? (
            <OrderTotals preview={preview} />
          ) : (
            <View style={styles.totalLine}>
              <Text style={styles.totalLabel}>Total</Text>
              <Text style={styles.totalValue} {...FIT_ONE_LINE}>{describeSaleValue(value)}</Text>
            </View>
          )}
        </View>

        {draft.remoteId !== null && <OrderCommissionBlock orderId={draft.remoteId} stamp={updatedAt} offline={offline} />}

        <View style={styles.actions}>
          {actions.continue && (
            <Pressable style={styles.primary} onPress={() => onContinue(draft.localId)} accessibilityRole="button" accessibilityLabel="Editar pedido">
              <Text style={styles.primaryText}>{`Editar ${noun}`}</Text>
            </Pressable>
          )}
          {unconfirmed && (
            <Text style={styles.explanation} accessibilityRole="alert">{draft.sendError}</Text>
          )}
          {unconfirmed && !enforceDiscountLimit && (
            <Pressable style={[styles.secondary, confirming && styles.off]} disabled={confirming} onPress={() => void tryConfirm()} accessibilityRole="button" accessibilityLabel="Reenviar" accessibilityState={{ disabled: confirming, busy: confirming }}>
              <Text style={styles.secondaryText}>{confirming ? "Enviando ao Sankhya" : "Reenviar"}</Text>
            </Pressable>
          )}
          {canEdit && !(unconfirmed && enforceDiscountLimit) && onEdit !== undefined && !actions.continue && draft.remoteId !== null && (
            <Pressable style={styles.primary} onPress={editSent} accessibilityRole="button" accessibilityLabel="Editar">
              <Text style={styles.primaryText}>Editar</Text>
            </Pressable>
          )}
          {actions.send && (
            <Pressable
              style={[styles.primary, confirming && styles.off]}
              disabled={confirming}
              onPress={() => void tryConfirm()}
              accessibilityRole="button"
              accessibilityLabel={draft.sendState === "refused" ? "Tentar de novo" : "Confirmar"}
              accessibilityState={{ disabled: confirming, busy: confirming }}
            >
              <Text style={styles.primaryText}>{confirming ? "Enviando ao Sankhya" : draft.sendState === "refused" ? "Tentar de novo" : "Confirmar"}</Text>
            </Pressable>
          )}
          {actions.resend && !actions.send && (
            <Pressable style={[styles.secondary, confirming && styles.off]} disabled={confirming} onPress={() => void tryConfirm()} accessibilityRole="button" accessibilityLabel="Tentar de novo" accessibilityState={{ disabled: confirming, busy: confirming }}>
              <Text style={styles.secondaryText}>{confirming ? "Enviando ao Sankhya" : "Tentar de novo"}</Text>
            </Pressable>
          )}
          {orderPdf !== undefined && lines.length > 0 && (
            <Pressable style={[styles.secondary, sharing && styles.off]} disabled={sharing} onPress={() => void sharePdf()} accessibilityRole="button" accessibilityLabel="Compartilhar PDF" accessibilityState={{ disabled: sharing, busy: sharing }}>
              <Text style={styles.secondaryText}>{sharing ? "Gerando PDF..." : "Compartilhar PDF"}</Text>
            </Pressable>
          )}
          {orderPdf !== undefined && lines.length > 0 && <SendOrderButton send={sendToCustomer} serverId={draft.status === "synced" ? draft.remoteId : null} />}
          {canConvert && (
            <SearchSelectField
              emptyLabel="Transformar em pedido"
              options={convertTargets.map((target) => ({ code: target.code, label: target.name }))}
              selectedCode={null}
              onSelect={(code) => void convertQuote(code)}
              plainUpTo={6}
              searchLabel="Pesquisar tipo de operação"
              optionPrefix="Operação"
              trigger={(open) => (
                <Pressable
                  style={[styles.primary, duplicating && styles.off]}
                  disabled={duplicating}
                  onPress={() => askConvert(open)}
                  accessibilityRole="button"
                  accessibilityLabel="Transformar em pedido"
                  accessibilityState={{ disabled: duplicating, busy: duplicating }}
                >
                  <Text style={styles.primaryText}>{duplicating ? "Transformando..." : "Transformar em pedido"}</Text>
                </Pressable>
              )}
            />
          )}
          {actions.duplicate && (
            <Pressable style={styles.secondary} onPress={() => onDuplicate(draft.localId)} accessibilityRole="button" accessibilityLabel="Duplicar pedido">
              <Text style={styles.secondaryText}>Duplicar</Text>
            </Pressable>
          )}
          {actions.delete && (
            <Pressable style={styles.danger} onPress={confirmDelete} accessibilityRole="button" accessibilityLabel="Excluir pedido">
              <Text style={styles.dangerText}>Excluir</Text>
            </Pressable>
          )}
          {!actions.delete && draft.remoteId !== null && <Text style={styles.meta}>{`${isQuotationView ? "Orçamentos" : "Pedidos"} já enviados ao Force não podem ser excluídos por aqui.`}</Text>}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background, position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl, gap: spacing.md, position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: colors.background },
  message: { fontSize: 15, color: colors.textMuted, textAlign: "center" },
  bar: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  back: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  backText: { fontSize: 16, fontWeight: "700", color: colors.navy },
  priceChange: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  content: { padding: spacing.lg, gap: spacing.md },
  card: { backgroundColor: colors.surface, borderRadius: 8, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.sm },
  customer: { fontSize: 20, fontWeight: "800", color: colors.text },
  statusLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  releaseLabel: { fontSize: 14, fontWeight: "700" },
  explanation: { fontSize: 14, color: colors.text },
  meta: { fontSize: 13, color: colors.textMuted },
  notes: { fontSize: 14, color: colors.text },
  section: { fontSize: 15, fontWeight: "800", color: colors.navy },
  item: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm, gap: 2 },
  itemName: { fontSize: 15, fontWeight: "600", color: colors.text },
  itemTotal: { flexShrink: 1, fontSize: 14, fontWeight: "700", color: colors.navy },
  totalLine: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
  totalLabel: { fontSize: 15, fontWeight: "700", color: colors.text },
  totalValue: { flexShrink: 1, fontSize: 16, fontWeight: "800", color: colors.navy },
  alert: { backgroundColor: colors.errorBackground, borderRadius: 8, padding: spacing.md, gap: spacing.sm },
  alertTitle: { fontSize: 14, fontWeight: "700", color: colors.text },
  alertLine: { fontSize: 13, color: colors.text },
  row: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  actions: { gap: spacing.sm },
  primary: { minHeight: 48, borderRadius: 8, backgroundColor: colors.navy, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  primaryText: { color: colors.onNavy, fontSize: 15, fontWeight: "700" },
  secondary: { minHeight: 48, borderRadius: 8, borderWidth: 1, borderColor: colors.navy, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  secondaryText: { color: colors.navy, fontSize: 15, fontWeight: "700" },
  danger: { minHeight: 48, borderRadius: 8, borderWidth: 1, borderColor: colors.red, alignItems: "center", justifyContent: "center" },
  dangerText: { color: colors.red, fontSize: 15, fontWeight: "700" },
  off: { opacity: 0.45 },
});

/** Shared with the online read-only view of an order the device does not hold. */
export const saleDetailStyles = styles;
