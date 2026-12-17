import { ApproveOrderDialog } from "../components/approve-order-dialog";
import { SendToCustomerButton } from "../components/send-to-customer-button";
import { SendToCustomerDialog } from "../components/send-to-customer-dialog";
import { MinimumOrderDialog, minimumWarningOf } from "../components/minimum-order-dialog";
import { OrderPriceReviewDialog } from "../components/order-price-review-dialog";
import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FieldError,
  FormField,
  Input,
  Money,
  PageHeader,
  SearchSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SkeletonLines,
  StatusBadge,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  formatQuantity,
  toast,
} from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { BookmarkPlus, MoreHorizontal, Percent, Save, Send, Trash2, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { BulkEntryDialog, type BulkEntryItem } from "../components/bulk-entry-dialog";
import { CustomerContextBar } from "../components/customer-context-bar";
import { CustomerFichaDialog } from "../components/customer-ficha";
import { ExternalOrder } from "../components/external-order";
import { ProductImage } from "../components/product-image";
import { CustomerPicker, type PickedCustomer } from "../components/customer-picker";
import { DeleteOrderDialog } from "../components/delete-order-dialog";
import { SendProgressDialog } from "../components/send-progress-dialog";
import { DuplicateAsOrderButton } from "../components/duplicate-as-order-button";
import { DuplicateOrderButton } from "../components/duplicate-order-button";
import { BulkDiscountDialog } from "../components/discount-dialogs";
import { DISCOUNT_ABOVE_LIMIT_MESSAGE, classifyBulk, formatLimit, limitOf, lineExceedsLimit, sellerLimitContext, withSellerLimit } from "../lib/discount-limit";
import { sessionQueryOptions } from "../lib/auth-client";
import { NO_PRICE_TEXT, PriceCell } from "../components/price-cell";
import { INITIAL_PRODUCT_FILTERS, ProductBrowser, type ProductFilters } from "../components/product-browser";
import { OrderCommission } from "../components/management/order-commission";
import { PrintOrderButton } from "../components/print-order-button";
import { QueryError } from "../components/query-error";
import { SaveTemplateDialog } from "../components/save-template-dialog";
import { ApiRequestError } from "../lib/api";
import { ERP_SUBMISSION_DISABLED, convertQuote, createOrder, editOrder, replaceOrder, submitOrder, verifyOrderDelivery } from "../lib/api-mutations";
import { errorStatus } from "../lib/http-error";
import { useRefreshOrdersInView } from "../lib/realtime";
import { ORDER_DETAIL_REFETCH_MS, carriersQueryOptions, myDiscountLimitsQueryOptions, myMinimumOrderQueryOptions, productGroupsQueryOptions, orderEntryConfigurationQueryOptions, customerQueryOptions, orderQueryOptions, productQueryOptions, queryKeys } from "../lib/api-queries";
import { useApi, useAppServices } from "../lib/app-context";
import { useLoadedDataset, requireDataset } from "../lib/dataset";
import { approvalsEnabled } from "../lib/discount-authority";
import { describeApiError, submitConflictText } from "../lib/error-message";
import { ErpStageChip, ErpStagePanel } from "../components/order-stage";
import { ErpBillingBadge, ErpReleaseBadge, OrderStatusBadge } from "../components/order-status-badges";
import { erpBillingItemText, erpBillingText, erpReleaseEventText, erpReleaseMessages, erpStatusText, orderReference, orderReviewLabel, orderReviewReasons, orderStatusView } from "../lib/labels";
import {
  describeIssue,
  issuesByLine,
  discountProblemMessages,
  isLinePriceOrderable,
  lineFromOrderItem,
  lineFromProduct,
  listPriceOfLine,
  parseQuantityInput,
  quantityProblemText,
  previewDraft,
  quantityProblemMessages,
  summarizeCart,
  toRequestItems,
  type EditorLine,
} from "../lib/order-draft";

import { documentKindOf, isIpiFreeTopRules, documentVocabulary, isOrderDeletable, ORDER_HEADER_ISSUE_LABEL, orderHeaderIssues, type DocumentKind, type OrderHeaderIssueCode, UNCONFIRMED_DELIVERY_CODE, checkMinimumOrder, negotiationLockHint, placeRuleOf, minimumOrderOutcome } from "@salesforce/domain";

/** DOM ids of the mandatory header fields, so the first empty one can be focused. */
const HEADER_FIELD_ID: Record<OrderHeaderIssueCode, string> = {
  missing_top: "order-top",
  missing_negotiation_type: "order-negotiation",
  missing_freight_type: "order-freight",
  missing_carrier: "order-carrier",
};

type OrderDetail = ApiSchema<"OrderDetail">;
type FreightType = NonNullable<OrderDetail["freightType"]>;


export const SUBMIT_DISABLED_MESSAGE =
  "O envio ao Sankhya está desligado por enquanto. O pedido ficou salvo e nada foi enviado.";

/** ORD-1: editable as draft and as rejected-by-approver; editing an order awaiting approval returns it to draft. */
const EDITABLE_STATUSES: ReadonlySet<OrderDetail["status"]> = new Set(["draft", "approval_rejected", "awaiting_approval", "rejected"]);
export const SUBMIT_BLOCKED_MESSAGE =
  "O desconto passa do limite permitido. Reduza o desconto e confirme de novo.";
export const SUBMIT_AWAITING_MESSAGE = "O desconto precisa da aprovação de um gestor. O pedido segue depois da aprovação.";

const PRODUCT_SEARCH_ID = "order-product-search";
const CART_VIEW_ID = "order-view-cart";

type ItemsView = "produtos" | "carrinho";

/** Operation types the seller may pick: the name Sankhya gives each one, exactly as the server sent it (never the code). */
function topSelectOptions(
  tops: { options?: readonly { code: number; name: string }[] } | undefined,
  current: { topCode?: number | null; topName?: string | null } | null,
): { value: string; label: string }[] {
  const listed = (tops?.options ?? []).map((option) => ({ value: String(option.code), label: option.name }));
  if (current?.topCode != null && current.topName && !listed.some((option) => option.value === String(current.topCode))) {
    return [{ value: String(current.topCode), label: current.topName }, ...listed];
  }
  return listed;
}

const FREIGHT_OPTIONS: readonly { value: FreightType; label: string }[] = [
  { value: "CIF", label: "CIF" },
  { value: "FOB", label: "FOB" },
  { value: "SEM_FRETE", label: "Sem frete" },
];

/** Same rule as the other fields: a long list gets the search box, a short one stays a plain list in the same field. */
const SEARCH_FROM_OPTIONS = 7;

function newUuid(): string {
  return globalThis.crypto.randomUUID();
}

interface FailureView {
  title: string;
  messages: string[];
  correlationId?: string;
  reloadable: boolean;
}

/** Turns a failed save into user-facing text. Server `issues` are listed per item; the server stays authoritative. */
function describeSaveFailure(error: unknown): FailureView {
  if (error instanceof ApiRequestError) {
    if (error.code === "version_conflict") {
      return {
        title: "Pedido alterado em outro lugar",
        messages: ["Recarregue para ver a versão atual. Suas alterações não salvas serão perdidas."],
        correlationId: error.correlationId,
        reloadable: true,
      };
    }
    if (error.code === "not_editable_in_erp") {
      return { title: "Não foi possível editar", messages: ["Este pedido não pode mais ser editado."], correlationId: error.correlationId, reloadable: true };
    }
    if (error.code === "order_not_editable") {
      return {
        title: "Pedido não editável",
        messages: ["Ele já não pode ser editado. Recarregue para ver a situação."],
        correlationId: error.correlationId,
        reloadable: true,
      };
    }
    if (error.code === "idempotency_conflict") {
      return {
        title: "Pedido antigo",
        messages: ["Esta solicitação já foi registrada com outros dados. Refaça o pedido."],
        correlationId: error.correlationId,
        reloadable: false,
      };
    }
    if (error.issues.length > 0) {
      return {
        title: "Corrija os itens",
        messages: error.issues.map(describeIssue),
        correlationId: error.correlationId,
        reloadable: false,
      };
    }
  }
  const { title, description, correlationId } = describeApiError(error, "Não foi possível salvar");
  return { title, messages: [description], correlationId, reloadable: false };
}

function FailureAlert({ failure, onReload }: { failure: FailureView; onReload?: () => void }) {
  return (
    <Alert
      tone="danger"
      title={failure.title}
      action={
        failure.reloadable && onReload ? (
          <Button size="sm" onClick={onReload}>
            Recarregar
          </Button>
        ) : undefined
      }
    >
      {failure.messages.length === 1 ? (
        <span>{failure.messages[0]}</span>
      ) : (
        <ul className="m-0 list-disc pl-4">
          {failure.messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      {failure.correlationId ? (
        <span className="mt-1 block text-xs">
          Código de correlação: <span className="font-mono">{failure.correlationId}</span>
        </span>
      ) : null}
    </Alert>
  );
}

/** One half of the Produtos | Carrinho switch (pill style, `aria-pressed` so the state reaches assistive technology). */
function ViewPill({ id, active, onClick, children }: { id?: string; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      id={id}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="rounded-full px-3 py-[7px] text-sm font-medium text-fg-muted transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:text-on-accent aria-pressed:hover:text-on-accent"
    >
      {children}
    </button>
  );
}

interface EditorProps {
  order: OrderDetail | null;
  initialCustomer: PickedCustomer | null;
  onCreated: (id: string) => void;
  onClose: () => void;
  /** D-AB B2: a delivery went to the worker; the page (which survives the editor's re-keying) follows it in a dialog. */
  onSent: (sent: SentDocument) => void;
  /** "Enviar para o cliente": the saved order to link; held by the page for the same reason as the progress dialog. */
  onShare: (target: ShareTarget) => void;
  /** Page-level notice shown under the header (e.g. template lines left out of a draft created from a template). */
  notice?: ReactNode;
  /** RT-1: true while the form differs from the loaded order, so a background refetch must not re-seed (discard) it. */
  onUnsavedChange?: (unsaved: boolean) => void;
}

/** The saved order the "Enviar para o cliente" dialog links to. */
export interface ShareTarget {
  id: string;
  isNew: boolean;
  customerName: string;
  mobile: string;
  email: string;
}

/** The document the progress dialog follows. */
export interface SentDocument {
  id: string;
  isNew: boolean;
  kind: DocumentKind;
  reference: string;
}

function OrderEditor({ order, initialCustomer, onCreated, onClose, onSent, onShare, notice, onUnsavedChange }: EditorProps) {
  const api = useApi();
  const { authClient } = useAppServices();
  // Owner rule 2026-12-09: only a seller is held to the per-seller maximum discount (the server re-validates).
  const session = useQuery(sessionQueryOptions(authClient));
  const isSeller = session.data?.role === "seller";
  const queryClient = useQueryClient();
  const config = useQuery(orderEntryConfigurationQueryOptions(api));
  const loadedDataset = useLoadedDataset();

  // A delivery Sankhya never confirmed: only a manager sends it again (the server refuses the seller too).
  const unconfirmed = order?.status === "rejected" && order.erpDelivery?.errorCode === UNCONFIRMED_DELIVERY_CODE;
  const resendLocked = unconfirmed && isSeller;
  const baseReadOnly = order !== null && (!EDITABLE_STATUSES.has(order.status) || (order.status === "rejected" && order.erpNumber !== null) || resendLocked);
  // EDIT-1: "Editar" unlocks this editor for an order already in Sankhya; confirming calls editOrder, never replaceOrder.
  const [editing, setEditing] = useState(false);
  const readOnly = baseReadOnly && !editing;
  const lineCounter = useRef(0);
  const nextKey = () => `line-${(lineCounter.current += 1)}`;

  const [customer, setCustomer] = useState<PickedCustomer | null>(
    order ? { code: order.customerCode, name: order.customerName } : initialCustomer,
  );
  const [fichaOpen, setFichaOpen] = useState(false);
  /** `undefined` = the installation default (loaded asynchronously); `null` = explicitly none. */
  const [negotiationChoice, setNegotiationChoice] = useState<number | null | undefined>(order ? order.negotiationTypeCode : undefined);
  /** `undefined` = the installation default order TOP; a number = chosen (D-A). */
  const [topChoice, setTopChoice] = useState<number | undefined>(order?.topCode ?? undefined);
  /** Mandatory carrier: no default; a real carrier code picked on purpose. */
  const [carrierChoice, setCarrierChoice] = useState<number | null>(order?.carrierCode ?? null);
  const carriers = useQuery(carriersQueryOptions(api));
  /** Freight (mandatory): starts empty, never suggested; the seller chooses. */
  const [freightChoice, setFreightChoice] = useState<FreightType | null>(order ? order.freightType : null);
  const freightType: FreightType | null = freightChoice;
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [lines, setLines] = useState<EditorLine[]>(() =>
    order ? order.items.map((item, index) => lineFromOrderItem(item, `saved-${index}`)) : [],
  );
  // The seller's own discount rules (offline-capable on the app; here fetched): the shared domain resolver replaces the DESCMAX-only ceiling.
  const myLimits = useQuery(myDiscountLimitsQueryOptions(api));
  const limitGroups = useQuery(productGroupsQueryOptions(api));
  const myRules = myLimits.data?.rules;
  const limitContext = useMemo(
    () => sellerLimitContext(myRules ?? [], limitGroups.data?.items ?? []),
    [myRules, limitGroups.data],
  );
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- re-derives each line's ceiling when the limit context changes
    setLines((current) => {
      const next = current.map((line) => withSellerLimit(line, limitContext));
      return next.some((line, index) => line !== current[index]) ? next : current;
    });
  }, [limitContext, lines]);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  // P-09: the send stopped on a changed price; the review opens only when the seller asks for it.
  const [priceChanged, setPriceChanged] = useState(false);
  const [reviewingPrices, setReviewingPrices] = useState(false);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);
  const [sendFailure, setSendFailure] = useState<ReturnType<typeof describeApiError> | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  /** A different customer picked while items exist: waits for the seller's confirmation (prices depend on the customer). */
  // `picked: null` is the customer being cleared; the lines are priced for the current customer either way.
  const [pendingCustomer, setPendingCustomer] = useState<{ picked: PickedCustomer | null } | null>(null);
  /** Line keys ticked for a bulk action; keys of lines that no longer exist are ignored (see `selectedLines`). */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkEntryOpen, setBulkEntryOpen] = useState(false);
  const bulkEntryTriggerRef = useRef<HTMLButtonElement>(null);
  const [bulkQuantity, setBulkQuantity] = useState("");
  const [bulkProblem, setBulkProblem] = useState<string | null>(null);
  /** The last bulk removal, kept in memory so it can be undone; cleared by the next removal or when dismissed. */
  const [removed, setRemoved] = useState<{ line: EditorLine; index: number }[] | null>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const focusAfterRemoval = useRef(false);
  // The bar with the focused "Remover selecionados" unmounts on click: move focus to the undo button that replaces it.
  useEffect(() => {
    if (focusAfterRemoval.current && removed !== null) {
      focusAfterRemoval.current = false;
      undoButton.current?.focus();
    }
  }, [removed]);
  const quantityInputs = useRef(new Map<string, HTMLInputElement>());
  const discountInputs = useRef(new Map<string, HTMLInputElement>());
  const [massDiscountOpen, setMassDiscountOpen] = useState(false);
  const [groupDiscountOpen, setGroupDiscountOpen] = useState(false);
  /** "Produtos" (catalog table) or "Carrinho" (the order lines); a saved order with items opens on the cart. */
  const [view, setView] = useState<ItemsView>(order && order.items.length > 0 ? "carrinho" : "produtos");
  const cartQuantities = useMemo(() => new Map(lines.map((line) => [line.productCode, line.quantityText])), [lines]);
  const [productFilters, setProductFilters] = useState<ProductFilters>(INITIAL_PRODUCT_FILTERS);
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  // The product search lives in the "Produtos" view: switch to it first, then focus once it is on screen.
  const focusProductSearch = () => {
    setView("produtos");
    setSearchFocusRequest((count) => count + 1);
  };
  useEffect(() => {
    if (searchFocusRequest > 0) document.getElementById(PRODUCT_SEARCH_ID)?.focus();
  }, [searchFocusRequest]);

  const orderTops = config.data?.sales.orderTops;
  // Every new document starts on the operation the server pre-selects (the sales order); the last choice is never remembered.
  const orderTopCode = topChoice ?? orderTops?.newDocumentTopCode ?? orderTops?.defaultTopCode ?? null;
  // J3: the header TOP decides whether this is an order or a quote, and the texts follow.
  const docKind = documentKindOf(orderTopCode, { quoteTopCodes: orderTops?.quoteTopCodes, quotationTopCode: orderTops?.quotationTopCode });
  const vocab = documentVocabulary(docKind, order ? (order.erpNumber ?? null) : null);
  // Mandatory and chosen by the seller: no installation default is preselected.
  const negotiationTypeCode = negotiationChoice ?? null;

  const snapshot = (state: {
    customerCode: number | null;
    negotiation: number | null | undefined;
    top: number | undefined;
    carrier: number | null;
    freight: FreightType | null | undefined;
    notes: string;
    lines: readonly EditorLine[];
  }) => JSON.stringify([state.customerCode, state.negotiation, state.top ?? null, state.carrier, state.freight ?? null, state.notes, state.lines.map((l) => [l.productCode, l.quantityText, l.discountText.trim()])]);
  const [baseline] = useState(() =>
    snapshot({
      customerCode: order ? order.customerCode : (initialCustomer?.code ?? null),
      negotiation: order ? order.negotiationTypeCode : undefined,
      top: order?.topCode ?? undefined,
      carrier: order?.carrierCode ?? null,
      freight: order ? order.freightType : undefined,
      notes: order?.notes ?? "",
      lines: order ? order.items.map((item) => lineFromOrderItem(item, "baseline")) : [],
    }),
  );
  const changed =
    snapshot({
      customerCode: customer?.code ?? null,
      negotiation: negotiationChoice,
      top: topChoice,
      carrier: carrierChoice,
      freight: freightChoice,
      notes,
      lines,
    }) !== baseline;
  const dirty = !readOnly && changed;

  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty && (customer !== null || lines.length > 0);
  });
  useEffect(() => {
    onUnsavedChange?.(changed);
  }, [changed, onUnsavedChange]);
  const leavingRef = useRef(false);
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current && !leavingRef.current,
    enableBeforeUnload: () => dirtyRef.current && !leavingRef.current,
    withResolver: true,
  });

  const ipiFree = isIpiFreeTopRules(orderTops?.rules, orderTopCode);
  const preview = useMemo(() => previewDraft(lines, { ipiFree }), [lines, ipiFree]);
  const cartSummary = useMemo(() => summarizeCart(lines, preview.lines), [lines, preview]);
  /** Bulk removals of more than one line (and "Limpar carrinho") ask first; a single line goes away at once and can be undone. */
  const [confirmRemoval, setConfirmRemoval] = useState<"selected" | "all" | null>(null);
  const installationEnabled = config.data?.general.enabled ?? true;
  const blockedLine = (line: EditorLine) => config.data !== undefined && !isLinePriceOrderable(line.price.state, config.data);
  const hasBlockedLines = lines.some(blockedLine);

  // One idempotency key per distinct payload: a retry after a lost response resends the same key, an edited payload gets a new one.
  const requestIdRef = useRef<{ payload: string; id: string } | null>(null);

  const body = {
    customerCode: customer?.code ?? 0,
    negotiationTypeCode,
    topCode: orderTopCode,
    carrierCode: carrierChoice,
    freightType,
    notes: notes.trim() === "" ? null : notes.trim(),
    items: toRequestItems(lines),
  };

  // "Verificar agora": same delivery record, the worker asks Sankhya by origin before anything else (no second send).
  const verifyNow = useMutation({
    mutationFn: async () => {
      if (!order) throw new Error("O documento precisa estar salvo.");
      return verifyOrderDelivery(api, order.id);
    },
    onSuccess: async (result) => {
      if (result) queryClient.setQueryData(queryKeys.order(result.id), result);
      await queryClient.invalidateQueries({ queryKey: queryKeys.ordersAll });
      toast({ title: "Verificando o envio com o Sankhya", description: order ? orderReference(order, docKind) : undefined, tone: "success" });
    },
    onError: (error) => {
      toast({ title: "Não foi possível verificar agora", description: describeApiError(error, "Tente novamente em instantes").description, tone: "danger" });
    },
  });

  /** The navigation that the discard dialog blocked; "Salvar e sair" resumes it once the draft is saved. */
  const proceedRef = useRef<(() => void) | null>(null);
  const save = useMutation({
    mutationFn: async (mode: "confirm" | "draft" | "share" = "confirm") => {
      // The dataset this editor loaded under; unknown identity blocks the write before any request.
      const expectedDataset = requireDataset(loadedDataset);
      let saved: OrderDetail;
      if (order && editing) {
        // One idempotency key per distinct payload: a repeated tap resends the same id.
        const payload = JSON.stringify(body);
        if (requestIdRef.current?.payload !== payload) requestIdRef.current = { payload, id: newUuid() };
        const edited = await editOrder(api, order.id, { clientRequestId: requestIdRef.current.id, expectedVersion: order.version, expectedDataset, ...body });
        return { saved: edited, sent: edited, sendError: null, mode };
      }
      if (order && !dirty) saved = order; // saved before but never sent (switch off, failure): only the sending is repeated
      else if (order) saved = await replaceOrder(api, order.id, { expectedVersion: order.version, expectedDataset, ...body });
      else {
        const payload = JSON.stringify(body);
        if (requestIdRef.current?.payload !== payload) requestIdRef.current = { payload, id: newUuid() };
        saved = await createOrder(api, { clientRequestId: requestIdRef.current.id, expectedDataset, ...body });
      }
      // "Salvar e sair": saved on the server and still editable; nothing goes to Sankhya.
      // "Salvar e sair" and "Enviar para o cliente": saved on the server and still editable; nothing goes to Sankhya.
      if (mode !== "confirm") return { saved, sent: null, sendError: null, mode };
      // D-AA: confirming saves AND sends. The document stays saved whatever happens next; the idempotent submit makes a double click harmless.
      if ((saved.status !== "draft" && saved.status !== "approved") || saved.review !== null) return { saved, sent: null, sendError: null, mode };
      try {
        const sent = await submitOrder(api, saved.id);
        return { saved, sent: sent ?? saved, sendError: null, mode };
      } catch (error) {
        return { saved, sent: null, sendError: error, mode };
      }
    },
    onSuccess: async ({ saved, sent, sendError, mode }) => {
      const finalOrder = sent ?? saved;
      if (mode === "share") {
        if (!order) leavingRef.current = true; // the dialog blocks editing; the page navigates when it closes
        queryClient.setQueryData(queryKeys.order(finalOrder.id), finalOrder);
        await queryClient.invalidateQueries({ queryKey: queryKeys.ordersAll });
        onShare({
          id: finalOrder.id,
          isNew: !order,
          customerName: customer?.name ?? finalOrder.customerName,
          mobile: customerRegistry?.mobile ?? customerRegistry?.phone ?? "",
          email: customerRegistry?.email ?? "",
        });
        return;
      }
      if (mode === "draft") {
        leavingRef.current = true;
        queryClient.setQueryData(queryKeys.order(finalOrder.id), finalOrder);
        await queryClient.invalidateQueries({ queryKey: queryKeys.ordersAll });
        toast({ title: docKind === "quote" ? "Orçamento salvo" : "Pedido salvo", description: "Salvo no Force. Ainda não foi enviado ao Sankhya.", tone: "success" });
        const proceed = proceedRef.current;
        proceedRef.current = null;
        if (proceed) proceed();
        else onClose();
        return;
      }
      queryClient.setQueryData(queryKeys.order(finalOrder.id), finalOrder);
      await queryClient.invalidateQueries({ queryKey: queryKeys.ordersAll });
      await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      const reference = orderReference(finalOrder, docKind);
      setSubmitMessage(null);
      setSubmitNotice(null);
      setSendFailure(null);
      setPriceChanged(sendError instanceof ApiRequestError && sendError.reason === "price_changed");
      if (sent !== null) {
        const awaiting = sent.status === "awaiting_approval";
        if (awaiting) setSubmitNotice(SUBMIT_AWAITING_MESSAGE);
        toast({
          title: awaiting ? "Enviado para aprovação do desconto" : "Enviado ao Sankhya",
          description: reference,
          tone: "success",
        });
      } else if (sendError instanceof ApiRequestError && sendError.code === ERP_SUBMISSION_DISABLED) {
        setSubmitMessage(SUBMIT_DISABLED_MESSAGE);
        toast({ title: "Envio ao Sankhya desligado", description: `${reference} ficou registrado; nada foi enviado.`, tone: "warning" });
      } else if (sendError instanceof ApiRequestError && sendError.code === "discount_blocked") {
        setSubmitMessage(SUBMIT_BLOCKED_MESSAGE);
        toast({ title: "Salvo, mas não enviado", description: "O desconto passa do limite permitido.", tone: "warning" });
      } else if (sendError !== null) {
        setSubmitMessage(null);
        const described = describeApiError(sendError, "Não foi possível enviar ao Sankhya");
        const conflict = submitConflictText(sendError);
        setSendFailure(conflict === null ? described : { ...described, description: conflict });
        toast({ title: "Salvo, mas o envio falhou", description: described.description, tone: "danger" });
      } else {
        toast({ title: docKind === "quote" ? "Orçamento confirmado" : "Pedido confirmado", description: reference, tone: "success" });
      }
      // D-AB B2: a delivery that went to the worker is followed in a blocking dialog; leaving the screen waits for it.
      if (sent !== null && sent.status === "queued") {
        if (!order) leavingRef.current = true; // the modal blocks editing; the page navigates when the seller closes it
        onSent({ id: saved.id, isNew: !order, kind: docKind, reference: reference });
      } else if (!order) {
        leavingRef.current = true;
        onCreated(saved.id);
      }
    },
  });

  const [convertOpen, setConvertOpen] = useState(false);
  const convert = useMutation({
    mutationFn: async ({ topCode, accepted }: { topCode: number; accepted: boolean }) => {
      if (!order) throw new Error("O orçamento precisa estar salvo antes da conversão.");
      return convertQuote(api, order.id, { clientRequestId: newUuid(), expectedVersion: order.version, expectedDataset: requireDataset(loadedDataset), topCode, belowMinimumAccepted: accepted });
    },
    onSuccess: async (converted) => {
      queryClient.setQueryData(queryKeys.order(converted.id), converted);
      await queryClient.invalidateQueries({ queryKey: queryKeys.ordersAll });
      await queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      toast({ title: "Orçamento transformado em pedido", description: orderReference(converted, "order"), tone: "success" });
    },
    onError: (error) => {
      // A question, not a failure: the dialog below asks it.
      if (minimumWarningOf(error) !== null) return;
      const code = error instanceof ApiRequestError ? error.code : undefined;
      const text: Record<string, string> = {
        not_a_quotation: "Este documento já é um pedido. Recarregue a página.",
        version_conflict: "O orçamento foi alterado em outro lugar. Recarregue para ver a versão atual.",
        delivery_in_progress: "O envio ao Sankhya está em andamento. Aguarde terminar e tente de novo.",
        not_editable_in_erp: "Este orçamento não pode mais ser alterado no Sankhya.",
        erp_submission_disabled: SUBMIT_DISABLED_MESSAGE,
        validation_failed: "Este tipo de operação não está disponível para transformar. Escolha outro.",
      };
      // The minimum order refusal carries the owner's text with the value: shown as it is.
      const minimumRefusal = error instanceof ApiRequestError && error.issues.some((issue) => issue.code === "minimum_order") ? error.message : null;
      const description = minimumRefusal || (code && text[code]) || describeApiError(error, "Não foi possível transformar em pedido").description;
      if (code === "version_conflict" || code === "not_a_quotation" || code === "not_editable_in_erp" || code === "dataset_mismatch") reload();
      toast({ title: "Não foi possível transformar em pedido", description, tone: "danger" });
    },
  });

  const reload = () => {
    if (order) void queryClient.invalidateQueries({ queryKey: queryKeys.order(order.id) });
  };

  const anyLineAboveLimit = isSeller && lines.some(lineExceedsLimit);
  // Minimum order (owner 2026-12-10): the negotiation type's own and the seller's rule, against net items plus IPI; sellers only.
  const myMinimum = useQuery({ ...myMinimumOrderQueryOptions(api), enabled: isSeller });
  // The city and state rules follow the customer of the order.
  const customerRegistry = useQuery({ ...customerQueryOptions(api, customer?.code ?? 0), enabled: customer !== null }).data?.registry;
  const minimum =
    isSeller && !readOnly && preview.valid && lines.length > 0
      ? minimumOrderOutcome(
          checkMinimumOrder({
            total: preview.ipi.grandTotalEstimated,
            negotiationMinimum: config.data?.sales.negotiationTypes.find((type) => type.code === negotiationTypeCode)?.minimumOrderValue ?? null,
            negotiationAction: myMinimum.data?.negotiationAction ?? "warn",
            sellerRule: myMinimum.data?.rule ?? null,
            placeRule: placeRuleOf(myMinimum.data?.places ?? [], customerRegistry ?? null),
          }),
        )
      : null;
  const minimumBlocked = minimum?.action === "block";
  const [minimumPrompt, setMinimumPrompt] = useState<{ mode: "confirm" | "draft" | "share" } | null>(null);
  // A sales order (not a quote) is sent only after the seller says the customer approved it (owner 2026-12-15).
  const [approvalPrompt, setApprovalPrompt] = useState(false);
  const confirmSend = () => {
    if (docKind === "quote") save.mutate("confirm");
    else setApprovalPrompt(true);
  };
  const canSaveTemplate = customer !== null && lines.length > 0 && preview.valid;
  // Owner ruling 2026-11-13: lines that lost mobility or price block the sending of the SAVED document. Once the seller edits
  // the lines the list is stale (line numbers move), so the button is released and the server (authoritative) answers on save.
  const sendBlocks = order?.sendBlocks ?? [];
  const sendBlocked = !dirty && sendBlocks.length > 0;
  const saveIssuesByLine = issuesByLine(save.error instanceof ApiRequestError ? save.error.issues : []);
  const lineBlockMessages = (index: number): string[] => [
    ...(dirty ? [] : sendBlocks.filter((block) => block.lineNo === index + 1).map((block) => block.message)),
    ...(saveIssuesByLine.get(index) ?? []),
  ];
  const canSave = !readOnly && customer !== null && preview.valid && installationEnabled && !hasBlockedLines && !sendBlocked && !anyLineAboveLimit && !minimumBlocked && (order === null || dirty || editing ||(order.status === "draft" && order.review === null));
  // Shared rule (site, app, server): TOP, negotiation, freight and carrier are mandatory; saving here also sends.
  const headerIssues = orderHeaderIssues({ topCode: orderTopCode, negotiationTypeCode, freightType, carrierCode: carrierChoice });
  const [headerAttempted, setHeaderAttempted] = useState(false);
  const headerError = (code: OrderHeaderIssueCode) => (headerAttempted && headerIssues.includes(code) ? "Obrigatório" : undefined);
  const onSubmitForm = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave || save.isPending) return;
    if (headerIssues.length > 0) {
      setHeaderAttempted(true);
      toast({ title: "Preencha os campos obrigatórios", description: headerIssues.map((code) => ORDER_HEADER_ISSUE_LABEL[code]).join(", "), tone: "danger" });
      const first = headerIssues[0];
      const id = first === undefined ? undefined : HEADER_FIELD_ID[first];
      const element = id === undefined ? null : document.getElementById(id);
      element?.scrollIntoView({ block: "center", behavior: "smooth" });
      element?.focus({ preventScroll: true });
      return;
    }
    if (minimum !== null) {
      setMinimumPrompt({ mode: "confirm" });
      return;
    }
    confirmSend();
  };

  // "Salvar e sair": saves on the server without sending; needs a customer and valid lines, not the sending-only header fields.
  const canSaveDraft = !readOnly && customer !== null && preview.valid && !hasBlockedLines && !sendBlocked && !anyLineAboveLimit && !minimumBlocked && (order === null || dirty);
  const saveAndLeave = (proceed: (() => void) | null) => {
    if (!canSaveDraft || save.isPending) return;
    proceedRef.current = proceed;
    if (minimum !== null) {
      setMinimumPrompt({ mode: "draft" });
      return;
    }
    save.mutate("draft");
  };

  // "Enviar para o cliente": the link reads the order saved on the server, so anything unsaved is saved first (as "Salvar e sair" does).
  const canShare =
    !readOnly && !editing && customer !== null && lines.length > 0 && preview.valid && !hasBlockedLines && !sendBlocked && !anyLineAboveLimit && !minimumBlocked;
  const shareWithCustomer = () => {
    if (!canShare || save.isPending) return;
    if (minimum !== null && (order === null || dirty)) {
      setMinimumPrompt({ mode: "share" });
      return;
    }
    save.mutate("share");
  };

  const requestCustomer = (picked: PickedCustomer | null) => {
    if (picked?.code === customer?.code) return;
    // The prices on the lines were looked up for the current customer: never keep them under another one.
    // Clearing the customer counts: picking another one afterwards must not keep those lines.
    if (lines.length > 0) setPendingCustomer({ picked });
    else setCustomer(picked);
  };
  const confirmCustomerChange = () => {
    if (pendingCustomer === null) return;
    setCustomer(pendingCustomer.picked);
    setLines([]);
    // Nothing removed or selected before the change may come back under the new customer's prices.
    setRemoved(null);
    setSelected(new Set());
    setPendingCustomer(null);
  };

  const addBulkEntry = (items: BulkEntryItem[]) => {
    setLines((current) => [
      ...current,
      ...items.map((item) => ({ ...lineFromProduct(item.product, nextKey()), quantityText: item.quantityText })),
    ]);
    // The seller wants to see what the paste produced.
    setView("carrinho");
  };
  const planContext = {
    existingCodes: new Set(lines.map((line) => line.productCode)),
    // Until the configuration loads nothing is blocked here; the server revalidates every line on save.
    isPriceOrderable: (state: "priced" | "zero" | "none") =>
      config.data === undefined || isLinePriceOrderable(state, config.data),
  };

  const selectedLines = lines.filter((line) => selected.has(line.key));
  const allSelected = lines.length > 0 && selectedLines.length === lines.length;
  const toggleLine = (key: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const toggleAll = (on: boolean) => setSelected(on ? new Set(lines.map((line) => line.key)) : new Set());

  const removeKeys = (keys: ReadonlySet<string>) => {
    setRemoved(lines.flatMap((line, index) => (keys.has(line.key) ? [{ line, index }] : [])));
    setLines((current) => current.filter((line) => !keys.has(line.key)));
    setSelected(new Set());
    focusAfterRemoval.current = true;
  };
  const removeSelected = () => {
    if (selectedLines.length > 1) setConfirmRemoval("selected");
    else removeKeys(selected);
  };
  const confirmRemove = () => {
    if (confirmRemoval === "all") removeKeys(new Set(lines.map((line) => line.key)));
    else if (confirmRemoval === "selected") removeKeys(selected);
    setConfirmRemoval(null);
  };
  const undoRemoval = () => {
    if (removed === null) return;
    setLines((current) => {
      const next = [...current];
      // Ascending original positions restore the original order; a product added again meanwhile is not duplicated.
      for (const { line, index } of removed) {
        if (next.some((other) => other.productCode === line.productCode)) continue;
        next.splice(Math.min(index, next.length), 0, line);
      }
      return next;
    });
    setRemoved(null);
    document.getElementById(CART_VIEW_ID)?.focus();
  };
  const applyBulkQuantity = () => {
    const parsed = parseQuantityInput(bulkQuantity);
    if (!parsed.ok) {
      setBulkProblem(quantityProblemMessages[parsed.problem]);
      return;
    }
    setBulkProblem(null);
    const text = bulkQuantity.trim();
    setLines((current) => current.map((line) => (selected.has(line.key) ? { ...line, quantityText: text } : line)));
    setBulkQuantity("");
  };

  /** Enter in a quantity never submits the form: it moves to the next line's quantity, then to the product search. */
  const onQuantityKeyDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const next = lines[index + 1];
    if (next) quantityInputs.current.get(next.key)?.focus();
    else focusProductSearch();
  };

  /** Enter in a discount never submits the form either: it moves to the next priced line's discount, then to the product search. */
  const onDiscountKeyDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    const next = lines.slice(index + 1).find((line) => line.price.state !== "none");
    if (next) discountInputs.current.get(next.key)?.focus();
    else focusProductSearch();
  };

  /** Group and mass discounts only set each line's percentage; the seller can still adjust any line afterwards. */
  const onDiscountApplied = (next: EditorLine[], applied: number, scope: string) => {
    setLines(next);
    setView("carrinho");
    toast({
      title: applied === 0 ? "Nenhum item recebeu desconto" : "Desconto aplicado",
      description: applied === 0 ? "Itens sem preço não recebem desconto." : `${applied === 1 ? "1 item" : `${applied} itens`} ${scope}`,
      tone: applied === 0 ? "warning" : "success",
    });
  };

  const updateLine = (key: string, patch: Partial<EditorLine>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  /**
   * Owner rule 2026-12-09: a seller cannot go above the maximum discount of a product. The field does not keep the value
   * (it goes back to the previous one) and the line shows the message; managers and admins are not limited here.
   */
  const discountPrevious = useRef(new Map<string, string>());
  /** Lines whose typed discount was just refused (the message stays until the seller edits that field again). */
  const [refusedKeys, setRefusedKeys] = useState<ReadonlySet<string>>(new Set());
  const refuse = (keys: readonly string[]) => setRefusedKeys((current) => new Set([...current, ...keys]));
  const clearRefusal = (key: string) =>
    setRefusedKeys((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  /** Lines loaded from a saved order do not carry the limit: it is looked up from the catalog (cached) when needed. */
  const withLimits = async (list: EditorLine[]): Promise<EditorLine[]> => {
    const unknown = list.filter((line) => line.maxDiscountPercent === undefined && line.price.state !== "none");
    if (unknown.length === 0) return list;
    const found = new Map<number, string | null>();
    const groupOf = new Map<number, { code: number | null; name: string | null }>();
    await Promise.all(
      unknown.map(async (line) => {
        try {
          const detail = await queryClient.fetchQuery({ ...productQueryOptions(api, line.productCode), staleTime: 5 * 60_000, retry: false });
          found.set(line.productCode, detail.maxDiscountPercent ?? null);
          groupOf.set(line.productCode, { code: detail.groupCode ?? null, name: detail.groupName ?? null });
        } catch {
          // No limit known: no warning.
        }
      }),
    );
    if (found.size === 0) return list;
    const apply = (line: EditorLine) =>
      line.maxDiscountPercent === undefined && found.has(line.productCode)
        ? withSellerLimit({ ...line, group: line.group ?? groupOf.get(line.productCode), maxDiscountPercent: found.get(line.productCode) }, limitContext)
        : line;
    setLines((current) => current.map(apply));
    return list.map(apply);
  };
  // An old draft arrives without the limits: a seller needs them at once, so a line above the limit is flagged and blocks the send.
  const unknownLimits = isSeller ? lines.filter((line) => line.maxDiscountPercent === undefined && line.price.state !== "none").map((line) => line.productCode).join(",") : "";
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set only after the product details arrive
    if (unknownLimits !== "") void withLimits(lines);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only when the set of lines without a known limit changes
  }, [unknownLimits]);
  /** Called when the seller leaves a line's discount field (blur or Enter). */
  const commitDiscount = async (key: string) => {
    const text = lines.find((line) => line.key === key)?.discountText;
    if (text === undefined) return;
    const previous = discountPrevious.current.get(key) ?? "";
    if (text === previous) return;
    discountPrevious.current.set(key, text);
    if (!isSeller) return;
    const [line] = await withLimits(lines.filter((candidate) => candidate.key === key));
    if (!line || !lineExceedsLimit(line)) return;
    discountPrevious.current.set(key, previous);
    updateLine(key, { discountText: previous });
    refuse([key]);
  };
  const addLine = (line: EditorLine) => setLines((current) => [...current, line]);
  const applyBulkDiscount = async (next: EditorLine[], applied: number, scope: string) => {
    const enriched = await withLimits(next);
    if (!isSeller) {
      onDiscountApplied(enriched, applied, scope);
      return;
    }
    const { above } = classifyBulk(lines, enriched);
    if (above.length === 0) {
      onDiscountApplied(enriched, applied, scope);
      return;
    }
    // Lines above their maximum keep the discount they had; the others receive the new one.
    const before = new Map(lines.map((line) => [line.key, line]));
    const refused: string[] = [];
    const kept = enriched.map((line) => {
      const old = before.get(line.key);
      if (old && old.discountText !== line.discountText && lineExceedsLimit(line)) {
        refused.push(line.key);
        return { ...line, discountText: old.discountText };
      }
      return line;
    });
    refuse(refused);
    onDiscountApplied(kept, Math.max(0, applied - refused.length), scope);
    toast({ title: DISCOUNT_ABOVE_LIMIT_MESSAGE, description: `${refused.length === 1 ? "1 item ficou" : `${refused.length} itens ficaram`} com o desconto anterior.`, tone: "danger" });
  };

  const removedBar =
    removed !== null && removed.length > 0 ? (
      <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-xs" role="status">
        <span>{removed.length === 1 ? "1 item removido." : `${removed.length} itens removidos.`}</span>
        <Button ref={undoButton} type="button" size="sm" variant="secondary" onClick={undoRemoval}>
          Desfazer
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Dispensar aviso"
          onClick={() => {
            setRemoved(null);
            document.getElementById(CART_VIEW_ID)?.focus();
          }}
        >
          <X size={13} aria-hidden="true" />
        </Button>
      </div>
    ) : null;

  // Return types (`sellable: false`, e.g. 23/24) are never offered (D-B); absent = sellable.
  const negotiationTypes = (config.data?.sales.negotiationTypes ?? []).filter((type) => type.sellable !== false);
  const isQuotation = order !== null && orderTops?.quotationTopCode != null && order.topCode === orderTops.quotationTopCode;
  const topOptions = topSelectOptions(orderTops, order);
  const carrierItems = carriers.data?.items ?? [];
  const carrierUnlisted = carrierChoice !== null && !carrierItems.some((carrier) => carrier.code === carrierChoice);
  const submitFailure = sendFailure;
  const status = order ? orderStatusView(order) : null;
  const discountMode = config.data?.sales.discountAuthorityMode;
  const approvalsOn = approvalsEnabled(discountMode);

  return (
    <>
      <PageHeader
        title={order ? orderReference(order, docKind) : docKind === "quote" ? "Novo orçamento" : "Novo pedido"}
        badges={
          status ? (
            <>
              {order?.erpStage && order.status === "sent" ? (
                <ErpStageChip stage={order.erpStage} />
              ) : order ? <OrderStatusBadge order={order} /> : <StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
              {order?.erpStatus ? <ErpStatusBadges status={order.erpStatus} /> : null}
              {order?.erpBilling ? (
                <ErpBillingBadge state={order.erpBilling.state} />
              ) : order?.erpRelease ? (
                <ErpReleaseBadge state={order.erpRelease.state} />
              ) : null}
              {order?.expedicao === undefined ? null : <StatusBadge tone="neutral">{order.expedicao ? "Expedição: marcada" : "Expedição: não marcada"}</StatusBadge>}
            </>
          ) : undefined
        }
        actions={
          order ? (
            <>
              <PrintOrderButton orderId={order.id} order={order} label={orderReference(order, docKind)} disabled={dirty || order.items.length === 0} />
              {/* While assembling, the button of the bar below saves and sends; afterwards this one sends the order as it is. */}
              {baseReadOnly ? <SendToCustomerButton order={order} /> : null}
              {order.canConvert === true && (order.convertTargets?.length ?? 0) > 0 ? (
                <Popover open={convertOpen} onOpenChange={setConvertOpen}>
                  <PopoverTrigger asChild>
                    <Button type="button" variant="secondary" loading={convert.isPending} disabled={dirty || convert.isPending} aria-haspopup="listbox">
                      Transformar em pedido
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" sideOffset={4} className="w-72 rounded-md border border-line-strong p-2">
                    <div role="listbox" aria-label="Tipo de operação do pedido" className="flex flex-col">
                      {(order.convertTargets ?? []).map((target) => (
                        <button
                          key={target.code}
                          type="button"
                          role="option"
                          aria-selected={false}
                          className="flex h-11 items-center rounded-sm px-2.5 text-left text-sm hover:bg-accent-weak focus-visible:bg-accent-weak"
                          onClick={() => {
                            setConvertOpen(false);
                            convert.mutate({ topCode: target.code, accepted: false });
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate">{target.name}</span>
                        </button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              ) : null}
              {order.canEdit === true && !editing && !resendLocked ? (
                <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                  Editar
                </Button>
              ) : null}
              {isQuotation ? <DuplicateAsOrderButton order={order} disabled={dirty} /> : <DuplicateOrderButton order={order} disabled={dirty} />}
            </>
          ) : undefined
        }
      />

      {customer ? <CustomerContextBar customerCode={customer.code} customerName={customer.name} canShare={order === null && !readOnly} onOpenFicha={() => setFichaOpen(true)} /> : null}

      {notice}
      {order?.erpStage ? <ErpStagePanel stage={order.erpStage} /> : null}
      {order?.erpRelease || order?.erpBilling ? <ErpReleasePanel release={order.erpRelease ?? null} billing={order.erpBilling ?? null} /> : null}
      {!installationEnabled ? (
        <Alert tone="warning" title="Pedidos ainda não habilitados">
          A instalação ainda não está habilitada para pedidos. Você pode consultar, mas não salvar.
        </Alert>
      ) : null}
      {order?.review ? (
        <Alert tone="warning" title={orderReviewLabel}>
          {orderReviewReasons[order.review.customerBlock]} O envio ao Sankhya fica bloqueado até o cliente voltar a estar disponível; nada no pedido foi alterado.
        </Alert>
      ) : null}
      {order?.status === "unknown" ? (
        <Alert tone="info" title="Conferindo envio">
          <Button type="button" variant="secondary" loading={verifyNow.isPending} onClick={() => verifyNow.mutate()}>
            Verificar agora
          </Button>
        </Alert>
      ) : null}
      {order?.convertedInto ? (
        <Alert tone="info" title={order.convertedInto.erpNumber != null ? `CONVERTIDO EM PEDIDO nº ${order.convertedInto.erpNumber}` : "CONVERTIDO EM PEDIDO"} />
      ) : null}
      {order?.status === "draft" && order.dryRun ? (
        <Alert tone="info" title="Simulado, não enviado">
          Simulado em {new Date(order.dryRun.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} — não enviado ao Sankhya (assinatura {order.dryRun.payloadHash.slice(0, 12)}). Para enviar de verdade, confirme o pedido de novo quando o envio estiver ligado.
        </Alert>
      ) : null}
      {save.isError ? <FailureAlert failure={describeSaveFailure(save.error)} onReload={order ? reload : undefined} /> : null}
      {unconfirmed ? (
        <Alert tone="warning" title="O Sankhya não confirmou o pedido">
          {isSeller ? "Só o gerente pode reenviar, depois de conferir no Sankhya." : "Confira no Sankhya antes de reenviar."}
        </Alert>
      ) : null}
      {approvalsOn && order?.approval && (order.status === "approval_rejected" || order.status === "approved" || order.status === "awaiting_approval") ? (
        <Alert
          tone={order.status === "approval_rejected" ? "danger" : order.status === "approved" ? "info" : "warning"}
          title={order.status === "awaiting_approval" ? "Aguardando aprovação de desconto" : order.status === "approved" ? "Desconto aprovado" : "Desconto reprovado"}
        >
          {order.status === "awaiting_approval"
            ? `Nível de aprovação: ${order.approval.requestedLevel === "director" ? "Diretoria" : "Gerente"}.`
            : `Decidido por ${order.approval.decidedByName ?? "aprovador"}.`}
          {order.approval.comment ? <span className="mt-1 block">Comentário: {order.approval.comment}</span> : null}
        </Alert>
      ) : null}
      {submitNotice ? (
        <Alert tone="info" title="Enviado para aprovação" onDismiss={() => setSubmitNotice(null)}>
          {submitNotice}
        </Alert>
      ) : null}
      {submitMessage ? (
        <Alert tone="warning" title="Envio ao Sankhya indisponível" onDismiss={() => setSubmitMessage(null)}>
          {submitMessage}
        </Alert>
      ) : null}
      {submitFailure ? (
        <Alert tone="danger" title={submitFailure.title}>
          {submitFailure.description}
          {submitFailure.correlationId ? (
            <span className="mt-1 block text-xs">
              Código de correlação: <span className="font-mono">{submitFailure.correlationId}</span>
            </span>
          ) : null}
          {priceChanged && order ? (
            <span className="mt-2 block">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  void queryClient.invalidateQueries({ queryKey: queryKeys.orderPriceReview(order.id) });
                  setReviewingPrices(true);
                }}
              >
                Atualizar preços
              </Button>
            </span>
          ) : null}
        </Alert>
      ) : null}
      {reviewingPrices && order ? <OrderPriceReviewDialog orderId={order.id} /> : null}

      <form onSubmit={onSubmitForm} noValidate aria-label="Pedido" className="flex flex-col gap-3 max-sm:pb-4">
        <Card>
          <CardHeader title="Dados do pedido" />
          <CardBody className="grid gap-4 md:grid-cols-2">
            <FormField label="Cliente" required>
              {(controlProps) => (
                <CustomerPicker {...controlProps} selected={customer} onSelect={(picked) => requestCustomer(picked)} disabled={readOnly} />
              )}
            </FormField>
            {topOptions.length > 0 ? (
              <FormField label="Tipo de operação" required id="order-top" error={headerError("missing_top")}>
                <SearchSelect
                  disabled={readOnly}
                  searchable={topOptions.length >= SEARCH_FROM_OPTIONS}
                  placeholder="Escolher tipo de operação"
                  searchLabel="Pesquisar tipo de operação"
                  options={topOptions}
                  value={orderTopCode === null ? null : String(orderTopCode)}
                  onValueChange={(next) => setTopChoice(Number(next))}
                />
              </FormField>
            ) : null}
            <FormField
              label="Tipo de negociação"
              required
              id="order-negotiation"
              error={headerError("missing_negotiation_type")}
              hint={config.isError ? "Tipos de negociação indisponíveis no momento." : undefined}
            >
              <SearchSelect
                disabled={readOnly || negotiationTypes.length === 0}
                rememberKey="negotiation"
                placeholder="Escolher tipo de negociação"
                searchLabel="Pesquisar tipo de negociação"
                options={negotiationTypes.map((type) => {
                  // Sellers only: below its minimum the type is listed, disabled, with the value (owner 2026-12-10).
                  const hint = isSeller && preview.valid ? negotiationLockHint(lines.length === 0 ? "0" : preview.ipi.grandTotalEstimated, type.minimumOrderValue ?? null) : null;
                  return { value: String(type.code), label: type.label, ...(hint === null ? {} : { disabled: true, hint }) };
                })}
                value={negotiationTypeCode === null ? null : String(negotiationTypeCode)}
                onValueChange={(next) => setNegotiationChoice(Number(next))}
              />
            </FormField>
            <FormField label="Frete" required id="order-freight" error={headerError("missing_freight_type")}>
              <SearchSelect
                disabled={readOnly}
                searchable={false}
                placeholder="Selecione…"
                searchLabel="Frete"
                options={FREIGHT_OPTIONS}
                value={freightType}
                onValueChange={(next) => setFreightChoice(next as FreightType)}
              />
            </FormField>
            <FormField
              label="Transportadora"
              required
              id="order-carrier"
              error={headerError("missing_carrier")}
              hint={carriers.isError ? "Transportadoras indisponíveis no momento." : undefined}
            >
              <SearchSelect
                disabled={readOnly || (carrierItems.length === 0 && carrierChoice === null)}
                rememberKey="carrier"
                placeholder="Escolher transportadora"
                searchLabel="Pesquisar transportadora"
                options={[
                  ...(carrierUnlisted ? [{ value: String(carrierChoice), label: `Transportadora ${carrierChoice} (indisponível)` }] : []),
                  ...[...carrierItems].sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" })).map((carrier) => ({ value: String(carrier.code), label: carrier.name })),
                ]}
                value={carrierChoice === null ? null : String(carrierChoice)}
                onValueChange={(next) => setCarrierChoice(Number(next))}
              />
            </FormField>
            <FormField label="Observações" className="md:col-span-2">
              <Textarea value={notes} maxLength={2000} readOnly={readOnly} onChange={(event) => setNotes(event.target.value)} />
            </FormField>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Itens" />
          {!readOnly ? (
            <>
              <CardBody className="flex flex-wrap items-center gap-2 border-b border-line">
                <div role="group" aria-label="Visualização dos itens" className="inline-flex rounded-full border border-line-strong bg-surface-2 p-0.5">
                  <ViewPill active={view === "produtos"} onClick={() => setView("produtos")}>
                    Produtos
                  </ViewPill>
                  <ViewPill id={CART_VIEW_ID} active={view === "carrinho"} onClick={() => setView("carrinho")}>
                    Carrinho ({lines.length})
                  </ViewPill>
                </div>
                <Button
                  ref={bulkEntryTriggerRef}
                  type="button"
                  variant="secondary"
                  className="rounded-full"
                  disabled={customer === null}
                  onClick={() => setBulkEntryOpen(true)}
                >
                  Lançamento múltiplo
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="rounded-full"
                  leftIcon={<Percent size={13} aria-hidden="true" />}
                  disabled={lines.length === 0}
                  title={lines.length === 0 ? "Adicione itens ao carrinho para aplicar desconto" : undefined}
                  onClick={() => setMassDiscountOpen(true)}
                >
                  Desconto em lote
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="rounded-full"
                  leftIcon={<Percent size={13} aria-hidden="true" />}
                  disabled={lines.length === 0}
                  title={lines.length === 0 ? "Adicione itens ao carrinho para aplicar desconto" : undefined}
                  onClick={() => setGroupDiscountOpen(true)}
                >
                  Desconto por grupo
                </Button>
                {lines.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="ml-auto rounded-full"
                    leftIcon={<Trash2 size={13} aria-hidden="true" />}
                    onClick={() => setConfirmRemoval("all")}
                  >
                    Limpar carrinho
                  </Button>
                ) : null}
              </CardBody>
              {view === "produtos" ? (
                <ProductBrowser
                  filters={productFilters}
                  onFiltersChange={setProductFilters}
                  customerCode={customer?.code ?? null}
                  cartQuantities={cartQuantities}
                  searchId={PRODUCT_SEARCH_ID}
                  onSetQuantity={(product, quantityText) =>
                    setLines((current) => current.map((line) => (line.productCode === product.code ? { ...line, quantityText } : line)))
                  }
                  onRemove={(product) => setLines((current) => current.filter((line) => line.productCode !== product.code))}
                  onAdd={(product, quantityText, discountText) => {
                    if (lines.some((line) => line.productCode === product.code)) {
                      toast({ title: "Produto já está no pedido", description: product.description, tone: "warning" });
                      return;
                    }
                    const added = withSellerLimit({ ...lineFromProduct(product, nextKey()), quantityText, discountText }, limitContext);
                    if (isSeller && lineExceedsLimit(added)) {
                      toast({ title: DISCOUNT_ABOVE_LIMIT_MESSAGE, description: product.description, tone: "danger" });
                      return;
                    }
                    addLine(added);
                  }}
                />
              ) : null}
            </>
          ) : null}
          {readOnly || view === "carrinho" ? (
            lines.length === 0 ? (
              <>
                {removedBar}
                <CardBody>
                  <p className="m-0 text-xs text-fg-muted">Nenhum item no carrinho.</p>
                </CardBody>
              </>
            ) : (
            <>
              {!readOnly && selectedLines.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent-weak px-3 py-2">
                  <span className="text-xs font-medium" aria-live="polite">
                    {selectedLines.length === 1 ? "1 item selecionado" : `${selectedLines.length} itens selecionados`}
                  </span>
                  <Input
                    size="sm"
                    inputMode="decimal"
                    autoComplete="off"
                    className="w-[110px]"
                    placeholder="Quantidade"
                    value={bulkQuantity}
                    aria-label="Quantidade para os selecionados"
                    aria-invalid={bulkProblem ? true : undefined}
                    onChange={(event) => {
                      setBulkQuantity(event.target.value);
                      setBulkProblem(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      applyBulkQuantity();
                    }}
                  />
                  <Button type="button" size="sm" variant="secondary" onClick={applyBulkQuantity}>
                    Aplicar quantidade
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger-outline"
                    leftIcon={<Trash2 size={13} aria-hidden="true" />}
                    onClick={removeSelected}
                  >
                    Remover selecionados
                  </Button>
                  {bulkProblem ? <FieldError>{bulkProblem}</FieldError> : null}
                </div>
              ) : null}
              {removedBar}
              <Table label="Itens do pedido" cards>
                <TableCaption>Itens do pedido</TableCaption>
                <TableHeader>
                  <TableRow>
                    {readOnly ? null : (
                      <TableHead>
                        <Checkbox
                          aria-label="Selecionar todos os itens"
                          checked={allSelected ? true : selectedLines.length > 0 ? "indeterminate" : false}
                          onCheckedChange={(value) => toggleAll(value === true)}
                        />
                      </TableHead>
                    )}
                    <TableHead numeric>#</TableHead>
                    <TableHead>Produto</TableHead>
                    <TableHead>Un.</TableHead>
                    <TableHead>Quantidade</TableHead>
                    <TableHead numeric>Preço unitário</TableHead>
                    <TableHead>Desc. (%)</TableHead>
                    <TableHead numeric>Total</TableHead>
                    <TableHead>
                      <span className="sr-only">Ações</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((line, index) => {
                    const linePreview = preview.lines[index];
                    const problem = linePreview?.quantityProblem;
                    const errorId = `qty-error-${line.key}`;
                    const discountProblem = linePreview?.discountProblem;
                    const discountErrorId = `discount-error-${line.key}`;
                    const noPrice = line.price.state === "none";
                    const discountLimit = limitOf(line.maxDiscountPercent);
                    const overLimit = lineExceedsLimit(line);
                    const limitRefused = isSeller && (overLimit || refusedKeys.has(line.key));
                    const limitHintId = `discount-limit-hint-${line.key}`;
                    const blocked = blockedLine(line);
                    return (
                      <TableRow key={line.key}>
                        {readOnly ? null : (
                          <TableCell>
                            <Checkbox
                              aria-label={`Selecionar ${line.description}`}
                              checked={selected.has(line.key)}
                              onCheckedChange={(value) => toggleLine(line.key, value === true)}
                            />
                          </TableCell>
                        )}
                        <TableCell numeric card="hide">{index + 1}</TableCell>
                        <TableCell wrap card="title" className="max-sm:order-first">
                          <span className="flex items-center gap-2">
                            <ProductImage image={line.image} description={line.description} decorative />
                            <span className="min-w-0">
                              <span className="font-medium">{line.description}</span>
                              <span className="block text-fg-muted">Código {line.productCode}</span>
                            </span>
                          </span>
                          {blocked ? <FieldError>Este item não pode ser pedido sem preço nesta instalação.</FieldError> : null}
                          {[...new Set(lineBlockMessages(index))].map((message) => (
                            <FieldError key={message}>{message}</FieldError>
                          ))}
                        </TableCell>
                        <TableCell label="Unidade">{line.unit}</TableCell>
                        <TableCell label="Quantidade">
                          <Input
                            size="sm"
                            inputMode="decimal"
                            autoComplete="off"
                            className="w-[110px]"
                            value={line.quantityText}
                            readOnly={readOnly}
                            aria-label={`Quantidade de ${line.description}`}
                            aria-invalid={problem ? true : undefined}
                            aria-describedby={problem ? errorId : undefined}
                            onChange={(event) => updateLine(line.key, { quantityText: event.target.value })}
                            onKeyDown={(event) => onQuantityKeyDown(event, index)}
                            ref={(element) => {
                              if (element) quantityInputs.current.set(line.key, element);
                              else quantityInputs.current.delete(line.key);
                            }}
                          />
                          {problem ? <FieldError id={errorId}>{quantityProblemText(problem, line.quantityStep)}</FieldError> : null}
                        </TableCell>
                        <TableCell numeric label="Preço unitário">
                          <PriceCell price={listPriceOfLine(line.price)} />
                        </TableCell>
                        <TableCell label="Desconto (%)">
                          <Input
                            size="sm"
                            inputMode="decimal"
                            autoComplete="off"
                            wrapperClassName={limitRefused ? "w-[90px] ring-1 ring-danger" : "w-[90px]"}
                            placeholder={noPrice ? "—" : "0"}
                            value={noPrice ? "" : line.discountText}
                            readOnly={readOnly}
                            disabled={noPrice}
                            title={noPrice ? "Item sem preço não recebe desconto" : undefined}
                            aria-label={`Desconto de ${line.description} (%)`}
                            aria-invalid={discountProblem || limitRefused ? true : undefined}
                            aria-describedby={[discountProblem ? discountErrorId : null, limitRefused ? `${discountErrorId}-limit` : null, discountLimit && !noPrice ? limitHintId : null].filter(Boolean).join(" ") || undefined}
                            onChange={(event) => {
                              clearRefusal(line.key);
                              updateLine(line.key, { discountText: event.target.value });
                            }}
                            onFocus={() => discountPrevious.current.set(line.key, line.discountText)}
                            onBlur={() => void commitDiscount(line.key)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && !event.nativeEvent.isComposing) void commitDiscount(line.key);
                              onDiscountKeyDown(event, index);
                            }}
                            ref={(element) => {
                              if (element) discountInputs.current.set(line.key, element);
                              else discountInputs.current.delete(line.key);
                            }}
                          />
                          {discountProblem ? <FieldError id={discountErrorId}>{discountProblemMessages[discountProblem]}</FieldError> : null}
                          {limitRefused ? <FieldError id={`${discountErrorId}-limit`}>{DISCOUNT_ABOVE_LIMIT_MESSAGE}</FieldError> : null}
                          {discountLimit && !noPrice ? (
                            <span
                              id={limitHintId}
                              data-testid={`discount-limit-${line.productCode}`}
                              className={overLimit ? "mt-1 flex items-center gap-1 text-xs font-medium text-warn" : "mt-1 block text-xs text-fg-muted"}
                            >
                              {overLimit ? <TriangleAlert size={12} aria-hidden="true" /> : null}
                              Máx. {formatLimit(discountLimit)}%
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell numeric label="Total">
                          <Money
                            value={linePreview?.item?.estimatedLineTotal ?? null}
                            fallback={line.price.state === "none" ? NO_PRICE_TEXT : "—"}
                          />
                        </TableCell>
                        <TableCell card="action">
                          {readOnly ? null : (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={`Remover ${line.description}`}
                              onClick={() => setLines((current) => current.filter((other) => other.key !== line.key))}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </>
            )
          ) : null}
          <CardBody className="border-t border-line">
            <dl aria-label="Resumo do pedido" className="m-0 flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 [&_dd]:whitespace-nowrap">
              <div className="flex items-baseline gap-2">
                <dt className="text-fg-muted">Itens</dt>
                <dd className="m-0 font-medium" data-testid="order-line-count">
                  {cartSummary.lineCount}
                </dd>
              </div>
              {cartSummary.quantities.length > 0 ? (
                <div className="flex items-baseline gap-2">
                  <dt className="text-fg-muted">Quantidade</dt>
                  <dd className="m-0 font-medium" data-testid="order-quantity">
                    {cartSummary.quantities.map(({ unit, quantity }) => `${formatQuantity(quantity)} ${unit}`).join(" · ")}
                  </dd>
                </div>
              ) : null}
              {preview.discounts.discountedLineCount > 0 ? (
                <>
                  <div className="flex items-baseline gap-2">
                    <dt className="text-fg-muted">Subtotal da tabela</dt>
                    <dd className="m-0 font-medium" data-testid="order-list-total">
                      <Money value={preview.discounts.listTotal} />
                    </dd>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <dt className="text-fg-muted">Descontos</dt>
                    <dd className="m-0 font-medium text-danger" data-testid="order-discount-total">
                      − <Money value={preview.discounts.discountTotal} />
                    </dd>
                  </div>
                </>
              ) : null}
              <div className="flex items-baseline gap-2">
                <dt className="text-fg-muted">Total sem IPI</dt>
                <dd className="m-0 font-medium" data-testid="order-total">
                  <Money value={preview.totals.estimatedTotal} />
                </dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-fg-muted">IPI</dt>
                <dd className="m-0 font-medium" data-testid="order-ipi">
                  <Money value={preview.ipi.ipiEstimated} />
                </dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-fg-muted">{preview.ipi.isPartial ? "Total parcial com IPI" : "Total com IPI"}</dt>
                <dd className="m-0 whitespace-nowrap text-base font-semibold sm:text-lg" data-testid="order-grand-total">
                  <Money value={preview.ipi.grandTotalEstimated} />
                </dd>
              </div>
            </dl>
            {preview.ipi.unavailableLineCount > 0 ? (
              <p className="m-0 mt-1 text-right text-xs text-fg-muted" data-testid="order-ipi-unavailable">
                {`IPI não disponível em ${preview.ipi.unavailableLineCount === 1 ? "1 item" : `${preview.ipi.unavailableLineCount} itens`}.`}
              </p>
            ) : null}
            {preview.ipi.exemptLineCount > 0 ? (
              <p className="m-0 mt-1 text-right text-xs text-fg-muted" data-testid="order-ipi-exempt">
                {`IPI isento/não informado em ${preview.ipi.exemptLineCount === 1 ? "1 item" : `${preview.ipi.exemptLineCount} itens`}.`}
              </p>
            ) : null}
            {preview.ipi.tariffLineCount > 0 ? (
              <p className="m-0 mt-1 text-right text-xs text-fg-muted" data-testid="order-ipi-tariff">
                {`IPI por pauta — não calculado em ${preview.ipi.tariffLineCount === 1 ? "1 item" : `${preview.ipi.tariffLineCount} itens`}.`}
              </p>
            ) : null}
            {cartSummary.invalidLineCount > 0 ? (
              <p className="m-0 mt-1 text-right text-xs text-danger">
                Há quantidade ou desconto inválido no carrinho. Corrija em Produtos.
              </p>
            ) : null}
            {preview.totals.isPartial ? (
              <p className="m-0 mt-1 text-right text-xs text-fg-muted">
                {preview.totals.unpricedLineCount === 1
                  ? "Pedido parcial: 1 item sem preço não entra no total."
                  : `Pedido parcial: ${preview.totals.unpricedLineCount} itens sem preço não entram no total.`}
              </p>
            ) : null}
            <div className="mt-3 flex justify-end border-t border-line pt-3">
              <Button
                type="button"
                variant="secondary"
                leftIcon={<BookmarkPlus size={14} aria-hidden="true" />}
                disabled={customer === null || lines.length === 0 || !preview.valid}
                title={canSaveTemplate ? undefined : "Escolha o cliente e informe quantidades válidas para salvar como recorrente"}
                onClick={() => setSavingTemplate(true)}
              >
                Salvar como recorrente
              </Button>
            </div>
          </CardBody>
        </Card>

        {order ? <OrderCommission orderId={order.id} version={order.version} /> : null}

        <div className="sticky bottom-0 z-20 -mx-3 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-3 py-2 shadow-[0_-2px_6px_rgba(0,0,0,0.06)] md:-mx-6 md:px-6">
          {!readOnly && sendBlocked ? (
            <p className="m-0 w-full text-xs text-danger sm:w-auto" role="status" data-testid="send-blocked-reason">
              Envio bloqueado: {sendBlocks.length === 1 ? "1 item" : `${sendBlocks.length} itens`} sem mobilidade ou sem preço. Remova-os para enviar.
            </p>
          ) : null}
          {minimum !== null ? (
            <p className={`m-0 w-full text-xs sm:w-auto ${minimumBlocked ? "text-danger" : "text-fg-muted"}`} role="status" data-testid="minimum-order-reason">
              {minimum.message}
            </p>
          ) : null}
          {!readOnly && hasBlockedLines ? (
            <p className="m-0 w-full text-xs text-danger sm:w-auto" role="status" data-testid="save-blocked-reason">
              Remova os itens sem preço para salvar.
            </p>
          ) : null}
          {!readOnly && !editing ? (
            <Button
              type="button"
              variant="secondary"
              leftIcon={<Send size={14} aria-hidden="true" />}
              loading={save.isPending && save.variables === "share"}
              disabled={!canShare || save.isPending}
              onClick={shareWithCustomer}
            >
              Enviar para o cliente
            </Button>
          ) : null}
          <Button type="button" variant="ghost" className="max-sm:hidden" leftIcon={<X size={14} aria-hidden="true" />} onClick={onClose}>
            {readOnly ? "Voltar" : "Cancelar"}
          </Button>
          {order && isOrderDeletable(order.status, order.erpNumber) ? (
            <Button
              className="max-sm:hidden"
              type="button"
              variant="danger-outline"
              leftIcon={<Trash2 size={14} aria-hidden="true" />}
              onClick={() => setDeleting(true)}
            >
              Excluir
            </Button>
          ) : null}
          <div className="sm:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="secondary" leftIcon={<MoreHorizontal size={14} aria-hidden="true" />} aria-label="Mais ações">
                  Mais
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {order && isOrderDeletable(order.status, order.erpNumber) ? (
                  <DropdownMenuItem destructive onSelect={() => setDeleting(true)}>
                    <Trash2 size={14} aria-hidden="true" /> Excluir
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={onClose}>
                  <X size={14} aria-hidden="true" /> {readOnly ? "Voltar" : "Cancelar"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {!readOnly ? (
            <Button
              type="button"
              variant="secondary"
              leftIcon={<Save size={14} aria-hidden="true" />}
              loading={save.isPending && save.variables === "draft"}
              disabled={!canSaveDraft || save.isPending}
              onClick={() => saveAndLeave(null)}
            >
              Salvar e sair
            </Button>
          ) : null}
          {!readOnly ? (
            <Button
              type="submit"
              variant="primary"
              leftIcon={<Save size={14} aria-hidden="true" />}
              loading={save.isPending && save.variables !== "draft" && save.variables !== "share"}
              disabled={!canSave}
            >
              {unconfirmed ? "Reenviar" : vocab.save}
            </Button>
          ) : null}
        </div>
      </form>

      {customer ? (
        <SaveTemplateDialog open={savingTemplate} onOpenChange={setSavingTemplate} customer={customer} items={toRequestItems(lines)} />
      ) : null}

      <MinimumOrderDialog
        message={minimumPrompt !== null ? (minimum?.message ?? "") : null}
        onCancel={() => setMinimumPrompt(null)}
        onConfirm={() => {
          const mode = minimumPrompt?.mode ?? "confirm";
          setMinimumPrompt(null);
          if (mode === "confirm") confirmSend();
          else save.mutate(mode);
        }}
      />
      <ApproveOrderDialog
        open={approvalPrompt}
        onCancel={() => setApprovalPrompt(false)}
        onConfirm={() => {
          setApprovalPrompt(false);
          save.mutate("confirm");
        }}
      />
      <MinimumOrderDialog
        message={convert.isError ? minimumWarningOf(convert.error) : null}
        onCancel={() => convert.reset()}
        onConfirm={() => {
          if (convert.variables) convert.mutate({ topCode: convert.variables.topCode, accepted: true });
        }}
      />

      <Dialog open={pendingCustomer !== null} onOpenChange={(open) => !open && setPendingCustomer(null)}>
        <DialogContent
          title="Trocar o cliente do pedido?"
          description={`Os preços dos produtos dependem do cliente. Ao ${pendingCustomer?.picked ? `trocar para ${pendingCustomer.picked.name}` : "remover o cliente"}, os itens já adicionados serão removidos e você escolhe os produtos de novo, com os preços do cliente escolhido.`}
          footer={
            <>
              <DialogClose asChild>
                <Button variant="secondary">Manter o cliente atual</Button>
              </DialogClose>
              <Button variant="danger" onClick={confirmCustomerChange}>
                Trocar e remover itens
              </Button>
            </>
          }
        >
          <p className="m-0 text-sm text-fg-muted">A troca ainda não é salva: ela só vale quando você salvar.</p>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmRemoval !== null} onOpenChange={(open) => !open && setConfirmRemoval(null)}>
        <DialogContent
          title={confirmRemoval === "all" ? "Limpar o carrinho?" : "Remover os itens selecionados?"}
          description={
            confirmRemoval === "all"
              ? `${lines.length === 1 ? "O item será removido" : `Os ${lines.length} itens serão removidos`} do carrinho.`
              : `${selectedLines.length} itens serão removidos do carrinho.`
          }
          footer={
            <>
              <DialogClose asChild>
                <Button variant="secondary">Manter itens</Button>
              </DialogClose>
              <Button variant="danger" onClick={confirmRemove}>
                {confirmRemoval === "all" ? "Limpar carrinho" : "Remover itens"}
              </Button>
            </>
          }
        >
          <p className="m-0 text-sm text-fg-muted">Depois de remover, você ainda pode desfazer enquanto não fizer outra remoção.</p>
        </DialogContent>
      </Dialog>

      {customer ? (
        <BulkEntryDialog
          open={bulkEntryOpen}
          onOpenChange={setBulkEntryOpen}
          customerCode={customer.code}
          existingCount={lines.length}
          planContext={planContext}
          onAdd={addBulkEntry}
          triggerRef={bulkEntryTriggerRef}
        />
      ) : null}

      <BulkDiscountDialog
        open={massDiscountOpen}
        onOpenChange={setMassDiscountOpen}
        lines={lines}
        onApply={(next, applied, text) => void applyBulkDiscount(next, applied, text === "" ? "sem desconto" : `com ${text}% de desconto`)}
      />
      <BulkDiscountDialog groupsOnly
        open={groupDiscountOpen}
        onOpenChange={setGroupDiscountOpen}
        lines={lines}
        onApply={(next, applied) => void applyBulkDiscount(next, applied, "com desconto por grupo")}
      />

      {customer ? <CustomerFichaDialog customerCode={customer.code} open={fichaOpen} onOpenChange={setFichaOpen} /> : null}

      <DeleteOrderDialog
        order={deleting && order ? { id: order.id, label: orderReference(order, docKind) } : null}
        onClose={() => setDeleting(false)}
        onDeleted={() => {
          leavingRef.current = true;
          toast({ title: "Excluído", tone: "success" });
          onClose();
        }}
      />

      <Dialog open={blocker.status === "blocked"} onOpenChange={(open) => !open && blocker.reset?.()}>
        <DialogContent
          title={order ? "Descartar as alterações?" : docKind === "quote" ? "Descartar o orçamento?" : "Descartar o pedido?"}
          description="O que você fez ainda não foi salvo."
          footer={
            <>
              <DialogClose asChild>
                <Button variant="secondary">Continuar editando</Button>
              </DialogClose>
              <Button variant="danger" onClick={() => blocker.proceed?.()}>
                Descartar
              </Button>
              <Button
                variant="primary"
                loading={save.isPending && save.variables === "draft"}
                disabled={!canSaveDraft || save.isPending}
                onClick={() => saveAndLeave(() => blocker.proceed?.())}
              >
                Salvar e sair
              </Button>
            </>
          }
        >
        </DialogContent>
      </Dialog>
    </>
  );
}

export interface OrderEditorPageProps {
  /** Existing order to open; omitted for a new order. */
  orderId?: string;
  /** Customer preselected for a new order (e.g. coming from the customer page). */
  initialCustomerCode?: number;
  onCreated: (id: string) => void;
  onClose: () => void;
  /** Notice rendered under the header of an existing order. */
  notice?: ReactNode;
}

/** Sankhya status next to the Force one; with pending release events the detail says why (D6b). */
function ErpStatusBadges({ status }: { status: NonNullable<ApiSchema<"OrderDetail">["erpStatus"]> }) {
  const { label, detail } = erpStatusText(status);
  return (
    <>
      <StatusBadge tone="info">{`Sankhya: ${label}`}</StatusBadge>
      {detail ? <StatusBadge tone="warning">{detail}</StatusBadge> : null}
    </>
  );
}

/** Release (liberação) in the order detail: a calm sentence and the reason (event description) per release line. */
function ErpReleasePanel({ release, billing }: { release: ApiSchema<"OrderDetail">["erpRelease"] | null; billing: ApiSchema<"OrderDetail">["erpBilling"] | null }) {
  const events = release?.events ?? [];
  const billedItems = (billing?.items ?? []).filter((item) => item.invoicedQuantity !== "0" || item.cutQuantity !== "0");
  return (
    <div className="mb-3 text-sm text-fg-muted" data-testid="erp-release">
      <p>{billing ? erpBillingText(billing) : release ? erpReleaseMessages[release.state] : null}</p>
      {billedItems.length > 0 ? (
        <ul className="mt-1 list-disc pl-5" data-testid="erp-billing-items">
          {billedItems.map((item) => (
            <li key={item.sequence} className={item.cutQuantity !== "0" ? "text-warn" : undefined}>
              Item {item.sequence} (produto {item.productCode}): {erpBillingItemText(item)}
            </li>
          ))}
        </ul>
      ) : null}
      {events.length > 0 ? (
        <ul className="mt-1 list-disc pl-5">
          {events.map((event) => (
            <li key={event.code}>{erpReleaseEventText(event)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function LoadingHeader({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <div aria-busy="true">
        <SkeletonLines lines={6} label="Carregando pedido…" />
      </div>
    </>
  );
}

function ExistingOrder({ orderId, onCreated, onClose, onSent, onShare, notice }: { orderId: string; onCreated: (id: string) => void; onClose: () => void; onSent: (sent: SentDocument) => void; onShare: (target: ShareTarget) => void; notice?: ReactNode }) {
  const api = useApi();
  const query = useQuery(orderQueryOptions(api, orderId));
  const tops = useQuery(orderEntryConfigurationQueryOptions(api)).data?.sales.orderTops;
  const deletedKind = documentKindOf(query.data?.topCode ?? null, { quoteTopCodes: tops?.quoteTopCodes, quotationTopCode: tops?.quotationTopCode });
  // RT-1: opening the detail (and returning to the tab) re-reads this order in Sankhya.
  useRefreshOrdersInView(query.data ? [query.data.id] : [], ORDER_DETAIL_REFETCH_MS);
  // RT-1: once the order was shown, a 404 on a background read means it was deleted in Sankhya: short notice, back to the list.
  const deletedInErp = query.isError && query.data !== undefined && errorStatus(query.error) === 404;
  const leftRef = useRef(false);
  useEffect(() => {
    if (!deletedInErp || leftRef.current) return;
    leftRef.current = true;
    toast({ title: deletedKind === "quote" ? "Este orçamento foi excluído no Sankhya" : "Este pedido foi excluído no Sankhya", tone: "warning" });
    onClose();
  }, [deletedInErp, deletedKind, onClose]);
  // While the form holds unsaved changes its key stays put: a background refetch (new version, new status) never discards them.
  // An editable order is keyed by status, a read-only one by server version (nothing to type there).
  const data = query.data;
  const editable = data !== undefined && EDITABLE_STATUSES.has(data.status) && !(data.status === "rejected" && data.erpNumber !== null);
  const nextKey = data === undefined ? "" : editable ? `${data.id}:edit:${data.status}` : `${data.id}:${data.version}`;
  const [lockedKey, setLockedKey] = useState<string | null>(null);
  const frozen = lockedKey !== null && data !== undefined && lockedKey.startsWith(`${data.id}:`);
  const formKey = frozen ? lockedKey : nextKey;
  const formKeyRef = useRef(formKey);
  useEffect(() => {
    formKeyRef.current = formKey;
  });
  const markUnsaved = useCallback((unsaved: boolean) => setLockedKey(unsaved ? formKeyRef.current : null), []);
  if (query.isPending) return <LoadingHeader title="Pedido" />;
  if (deletedInErp) return <LoadingHeader title="Pedido" />;
  if (query.isError && query.data === undefined) {
    // RT-1: an order deleted in Sankhya answers 404; that is the plain "not found" state, not an alarm to retry.
    const gone = errorStatus(query.error) === 404;
    return (
      <>
        <PageHeader title="Pedido" />
        <Card>
          <QueryError
            error={query.error}
            onRetry={gone ? undefined : () => void query.refetch()}
            retrying={query.isRefetching}
            title="Não foi possível carregar o pedido"
          />
        </Card>
      </>
    );
  }
  // Order born in the ERP: read-only, straight from the mirrored ERP document. The edit form (and its catalog price and IPI
  // estimates) is never mounted for it.
  if (query.data?.external === true) {
    const external = query.data;
    const quote = deletedKind === "quote";
    return (
      <ExternalOrder
        order={external}
        title={orderReference(external, deletedKind)}
        badges={
          <>
            {external.erpStage && external.status === "sent" ? <ErpStageChip stage={external.erpStage} /> : <OrderStatusBadge order={external} />}
            {external.erpStatus ? <ErpStatusBadges status={external.erpStatus} /> : null}
            {external.erpBilling ? <ErpBillingBadge state={external.erpBilling.state} /> : external.erpRelease ? <ErpReleaseBadge state={external.erpRelease.state} /> : null}
          </>
        }
        actions={
          <>
            <PrintOrderButton orderId={external.id} order={external} label={orderReference(external, deletedKind)} disabled={external.items.length === 0} />
            <SendToCustomerButton order={external} />
            {quote ? <DuplicateAsOrderButton order={external} /> : <DuplicateOrderButton order={external} />}
          </>
        }
        notice={
          <>
            {notice}
            {external.erpStage ? <ErpStagePanel stage={external.erpStage} /> : null}
            {external.erpRelease || external.erpBilling ? <ErpReleasePanel release={external.erpRelease ?? null} billing={external.erpBilling ?? null} /> : null}
          </>
        }
        onClose={onClose}
      />
    );
  }
  // RT-1: while the form differs from the loaded order its key stays put, so an automatic refetch never re-seeds what the
  // user typed (the save reads the current version from the prop).
  const lostEditing = frozen && !editable && formKey.includes(":edit:");
  return (
    <>
      {lostEditing ? (
        <Alert tone="warning" title="O pedido mudou de situação">
          Ele não pode mais ser editado. O que você digitou foi mantido na tela, mas não será salvo.
        </Alert>
      ) : null}
      <OrderEditor
        key={formKey}
        order={query.data}
        initialCustomer={null}
        onCreated={onCreated}
        onClose={onClose}
        onSent={onSent}
        onShare={onShare}
        notice={notice}
        onUnsavedChange={markUnsaved}
      />
    </>
  );
}

function NewOrder({
  initialCustomerCode,
  onCreated,
  onClose,
  onSent,
  onShare,
}: Omit<OrderEditorPageProps, "orderId" | "notice"> & { onSent: (sent: SentDocument) => void; onShare: (target: ShareTarget) => void }) {
  const api = useApi();
  const customer = useQuery({
    ...customerQueryOptions(api, initialCustomerCode ?? 0),
    enabled: initialCustomerCode !== undefined,
  });
  if (initialCustomerCode !== undefined && customer.isPending) return <LoadingHeader title="Novo pedido" />;
  const initial = customer.data ? { code: customer.data.code, name: customer.data.name } : null;
  return (
    <>
      {customer.isError ? (
        <Alert tone="warning" title="Não foi possível carregar o cliente indicado">
          Escolha o cliente abaixo para continuar. Se o problema persistir, o cliente pode estar fora da sua carteira.
        </Alert>
      ) : null}
      <OrderEditor order={null} initialCustomer={initial} onCreated={onCreated} onClose={onClose} onSent={onSent} onShare={onShare} />
    </>
  );
}

export function OrderEditorPage({ orderId, initialCustomerCode, onCreated, onClose, notice }: OrderEditorPageProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // D-AB B2: held above the editor, which is re-keyed on every server version and would drop the dialog.
  const [sending, setSending] = useState<SentDocument | null>(null);
  const [sharing, setSharing] = useState<ShareTarget | null>(null);
  const closeSharing = () => {
    const current = sharing;
    setSharing(null);
    if (current?.isNew) onCreated(current.id);
  };
  const closeSending = (deleted: boolean) => {
    const current = sending;
    setSending(null);
    if (current === null) return;
    void queryClient.invalidateQueries({ queryKey: queryKeys.order(current.id) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.ordersAll });
    if (deleted) onClose();
    else if (current.isNew) onCreated(current.id);
  };
  return (
    <>
      {orderId ? (
        <ExistingOrder orderId={orderId} onCreated={onCreated} onClose={onClose} onSent={setSending} onShare={setSharing} notice={notice} />
      ) : (
        <NewOrder initialCustomerCode={initialCustomerCode} onCreated={onCreated} onClose={onClose} onSent={setSending} onShare={setSharing} />
      )}
      {sharing !== null ? (
        <SendToCustomerDialog orderId={sharing.id} customerName={sharing.customerName} initialMobile={sharing.mobile} initialEmail={sharing.email} onClose={closeSharing} />
      ) : null}
      <SendProgressDialog
        orderId={sending?.id ?? null}
        kind={sending?.kind ?? "order"}
        reference={sending?.reference ?? ""}
        onClose={() => closeSending(false)}
        onDeleted={() => closeSending(true)}
        onNewOrder={() => { closeSending(false); void navigate({ to: "/pedidos/novo" }); }}
        onHome={() => { closeSending(false); void navigate({ to: "/" }); }}
      />
    </>
  );
}
