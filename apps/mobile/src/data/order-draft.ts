import type { DraftIssueCode, OrderItemInput } from "@salesforce/contracts";
import {
  buildOrderItem,
  computeDiscountSummary,
  computeLineTotal,
  computeOrderIpiFromRefs,
  computeOrderTotals,
  isLineOrderable,
  subtractTotals,
  sumQuantities,
  validateDiscountPercent,
  validateQuantity,
  type DecimalError,
  type IpiRef,
  type OrderDiscountSummary,
  type OrderIpi,
  type OrderItem,
  type OrderTotals,
  type ResolvedPrice,
} from "@salesforce/domain";
import type { ListPriceContext, OrderItem as OrderItemDto, ProductListItem } from "./ports";

/**
 * Mobile-side model of a new order draft, used only while online (MOB-4). Only product, quantity and the
 * discount percentage ever travel to the server; prices are always resolved there (P-09). The preview below
 * calls the SAME domain functions as the server (`buildOrderItem`, `computeOrderTotals`), so it is an estimate
 * from list prices only; the server response on save is authoritative. Mirrors `apps/web/src/lib/order-draft.ts`
 * (each client owns its own UI-state adapter; the commercial math itself lives only in `packages/domain`).
 */

/** A product's catalog group (`groupCode`/`groupName`), or `{ code: null, name: null }` for a product with none. */
export interface LineGroup {
  readonly code: number | null;
  readonly name: string | null;
}

export interface EditorLine {
  /** Stable React key (not sent to the server). */
  readonly key: string;
  readonly productCode: number;
  readonly description: string;
  readonly unit: string;
  /** Quantity as typed (pt-BR, decimal comma). */
  readonly quantityText: string;
  /** Catalog image version, to show the line thumbnail from the same cache as the grid; absent on reopened drafts. */
  readonly imageVersion?: string;
  /** Discount percentage as typed (pt-BR, decimal comma); empty = no discount. */
  readonly discountText: string;
  readonly price: ListPriceContext;
  /**
   * Catalog group, for the group discount (MOB-4a). `undefined` = not known yet (a line reopened from a saved
   * draft via `lineFromOrderItem`, which does not carry it — the group-discount sheet looks it up while open).
   */
  readonly group?: LineGroup;
  /** IPI reference for the display estimate (D-D); absent = "IPI não disponível". Never validated nor sent to the server. */
  readonly ipi?: IpiRef;
  /** Discount ceiling of the product (percent, decimal text) from the catalog; absent/`null` = no limit registered = never a warning. */
  readonly maxDiscountPercent?: string | null;
  /** Barcode (EAN) from the catalog cache, only for the order PDF; not part of the edited order. */
  readonly barcode?: string;
}

/**
 * Whether the line's typed discount is above its product's ceiling (blocks a seller, owner 2026-12-09; the server decides): no
 * limit registered, an unpriced line or an invalid text never exceeds. Compared as decimals, not as typed text.
 */
export function discountExceedsLimit(line: Pick<EditorLine, "discountText" | "maxDiscountPercent" | "price">, discountText: string = line.discountText): boolean {
  const limit = line.maxDiscountPercent;
  if (limit === null || limit === undefined || line.price.state === "none") return false;
  const parsed = parseDiscountInput(discountText);
  if (!parsed.ok) return false;
  const max = Number(limit);
  return Number.isFinite(max) && Number(parsed.value) > max;
}

/** Owner rule 2026-12-09: a seller never goes above the product's maximum discount. The same text the server answers with. */
export const DISCOUNT_ABOVE_LIMIT_MESSAGE = "Desconto acima do permitido. Fale com o time comercial.";

/** Keys of the lines whose typed discount is above their limit (an old draft, or a rule that changed since). */
export function linesAboveLimit(lines: readonly EditorLine[]): string[] {
  return lines.filter((line) => discountExceedsLimit(line)).map((line) => line.key);
}

/** Short pt-BR text of a limit for the field info: "12" -> "12", "12.50" -> "12,5". */
export function limitText(limit: string): string {
  const trimmed = limit.includes(".") ? limit.replace(/0+$/, "").replace(/\.$/, "") : limit;
  return trimmed.replace(".", ",");
}

export interface OverLimitItem {
  readonly key: string;
  readonly description: string;
  readonly limit: string;
  readonly typed: string;
}

/** The lines changed by a bulk apply (`before` -> `after`) whose new discount is above their limit, and how many changed lines stay within it. */
export function bulkOverLimit(before: readonly EditorLine[], after: readonly EditorLine[]): { over: OverLimitItem[]; within: number; withinItems: { key: string; description: string }[] } {
  const over: OverLimitItem[] = [];
  const withinItems: { key: string; description: string }[] = [];
  let within = 0;
  after.forEach((line, index) => {
    if (line === before[index]) return;
    if (discountExceedsLimit(line)) over.push({ key: line.key, description: line.description, limit: limitText(line.maxDiscountPercent as string), typed: line.discountText.trim().replace(/\s*%$/, "") });
    else {
      within += 1;
      withinItems.push({ key: line.key, description: line.description });
    }
  });
  return { over, within, withinItems };
}

export type QuantityProblem = "empty" | DecimalError;
export type QuantityParse = { ok: true; value: string } | { ok: false; problem: QuantityProblem };

/**
 * A quantity typed with a comma or a dot ("2,5", "2.5", "0,0001") becomes a decimal string validated by the domain
 * (positive, at most 4 decimals). Both separators together ("1.234,5") are ambiguous and refused, never guessed.
 */
export function parseQuantityInput(text: string): QuantityParse {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, problem: "empty" };
  if (trimmed.includes(",") && trimmed.includes(".")) return { ok: false, problem: "not_a_decimal" };
  const result = validateQuantity(trimmed.replace(",", "."));
  return result.ok ? { ok: true, value: result.value } : { ok: false, problem: result.error };
}

export const quantityProblemMessages: Record<QuantityProblem, string> = {
  empty: "Informe a quantidade.",
  not_a_decimal: "Quantidade inválida.",
  not_positive: "A quantidade deve ser maior que zero.",
  negative: "A quantidade deve ser maior que zero.",
  too_many_decimals: "No máximo 4 casas decimais.",
  out_of_range: "Quantidade acima do limite permitido.",
};

export type DiscountProblem = "dot_separator" | DecimalError;
export type DiscountParse = { ok: true; value: string } | { ok: false; problem: DiscountProblem };

/** A pt-BR discount ("12,5", optionally with a trailing %) becomes a decimal string validated by the domain (0 to 99.99, at most 2 decimals). Empty means no discount. */
export function parseDiscountInput(text: string): DiscountParse {
  const trimmed = text.trim().replace(/\s*%$/, "");
  if (trimmed === "") return { ok: true, value: "0" };
  if (trimmed.includes(".")) return { ok: false, problem: "dot_separator" };
  const result = validateDiscountPercent(trimmed.replace(",", "."));
  return result.ok ? { ok: true, value: result.value } : { ok: false, problem: result.error };
}

export const discountProblemMessages: Record<DiscountProblem, string> = {
  dot_separator: "Use vírgula como separador decimal.",
  not_a_decimal: "Desconto inválido.",
  not_positive: "Desconto inválido.",
  negative: "O desconto não pode ser negativo.",
  too_many_decimals: "No máximo 2 casas decimais.",
  out_of_range: "O desconto deve ser menor que 100%.",
};

/** Editor text of a stored percentage: "0" is shown as an empty field, "12.5" as "12,5". */
export function discountTextOf(percent: string): string {
  return percent === "0" ? "" : percent.replace(".", ",");
}

const QUANTITY_SCALE = 4;
const SCALE_FACTOR = 10n ** BigInt(QUANTITY_SCALE);
/** Step of a fractional line, in 1/10000 units (0,2). */
const FRACTIONAL_STEP = 2000n;

/** A validated quantity string ("2.5") as an integer count of 1/10000 units, so steps never touch binary floats. */
function toUnits(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * SCALE_FACTOR + BigInt(fraction.padEnd(QUANTITY_SCALE, "0"));
}

/** Back to the pt-BR text the editor shows: trailing zeros trimmed, decimal comma. */
function unitsToText(units: bigint): string {
  const whole = units / SCALE_FACTOR;
  const fraction = (units % SCALE_FACTOR).toString().padStart(QUANTITY_SCALE, "0").replace(/0+$/, "");
  return fraction === "" ? whole.toString() : `${whole.toString()},${fraction}`;
}

/** A fractional line moves by 0,2; a whole-number line by 1. There is no per-product step in the catalog data, so the line's own quantity decides. */
function stepUnitsOf(units: bigint): bigint {
  return units % SCALE_FACTOR === 0n ? SCALE_FACTOR : FRACTIONAL_STEP;
}

/** Adds one step to a line already in the cart (tapping the same product again in the catalog). An invalid typed quantity is treated as zero before adding, never as a text concatenation. */
export function incrementLineQuantity(line: EditorLine): EditorLine {
  const parsed = parseQuantityInput(line.quantityText);
  const units = parsed.ok ? toUnits(parsed.value) : 0n;
  return { ...line, quantityText: unitsToText(units + stepUnitsOf(units === 0n ? SCALE_FACTOR : units)) };
}

export type LineDecrement = { kind: "remove" } | { kind: "set"; quantityText: string };

/**
 * "−" on a catalog card: one step less (1 for a whole quantity, 0,2 for a fractional one). When nothing positive is
 * left the product leaves the cart; an invalid text returns null (no guessing: it is edited in the cart).
 */
export function decrementLineQuantity(line: EditorLine): LineDecrement | null {
  const parsed = parseQuantityInput(line.quantityText);
  if (!parsed.ok) return null;
  const units = toUnits(parsed.value);
  const next = units - stepUnitsOf(units);
  return next <= 0n ? { kind: "remove" } : { kind: "set", quantityText: unitsToText(next) };
}

export type QuantityCommit =
  | { kind: "set"; quantityText: string }
  /** Zero typed where "−" would take the product out of the cart (catalog). */
  | { kind: "remove" }
  | { kind: "revert"; problem: QuantityProblem };

/**
 * A typed quantity confirmed (blur / enter). Same validity as the +/− path: a positive pt-BR decimal of at most 4
 * places (`parseQuantityInput`), shown normalized. Zero is "remove" when `zeroRemoves` (catalog "−" at the minimum
 * step removes the product) and otherwise, like the cart "−" at the minimum step, changes nothing: the line goes back
 * to its last valid value. Invalid or empty text also goes back, with the problem for the inline message.
 */
export function commitQuantityText(typed: string, zeroRemoves: boolean): QuantityCommit {
  const parsed = parseQuantityInput(typed);
  if (parsed.ok) return { kind: "set", quantityText: unitsToText(toUnits(parsed.value)) };
  if (parsed.problem === "not_positive" && zeroRemoves) return { kind: "remove" };
  return { kind: "revert", problem: parsed.problem };
}

export function lineFromProduct(product: ProductListItem, key: string): EditorLine {
  return {
    key,
    ...(product.image?.version === undefined ? {} : { imageVersion: product.image.version }),
    productCode: product.code,
    description: product.description,
    unit: product.unit,
    quantityText: "1",
    discountText: "",
    price: product.listPrice,
    group: { code: product.groupCode, name: product.groupName },
    ipi: product.ipi ?? { status: "unavailable" },
    maxDiscountPercent: product.maxDiscountPercent ?? null,
  };
}

/**
 * A comparable fingerprint of what the seller can edit in an order (customer, header choices, and each line's product,
 * quantity text and discount text). Two equal fingerprints mean there is nothing unsaved to lose; used to decide when
 * leaving or discarding an order needs a confirmation.
 */
export function orderSignature(customerCode: number | null, lines: readonly EditorLine[], header: Readonly<Record<string, string | number | null>> = {}): string {
  return JSON.stringify([customerCode, header, lines.map((line) => [line.productCode, line.quantityText.trim(), line.discountText.trim()])]);
}

/** Missing or inconsistent price data on a saved order line is treated as "no price", never fabricated (mirrors `resolvedPriceOf`). */
function priceFromOrderItem(item: OrderItemDto): ListPriceContext {
  if (item.priceState !== "none" && item.unitListPrice !== null && item.priceTableCode !== null && item.priceVersionId !== null) {
    return { state: item.priceState, unitPrice: item.unitListPrice, tableCode: item.priceTableCode, versionId: item.priceVersionId };
  }
  return { state: "none", tableCode: item.priceTableCode, versionId: item.priceVersionId, noPriceReason: "no_price_row" };
}

/** Rebuilds an editor line from a saved order item, to reopen an existing draft for editing (mirrors `apps/web`'s `lineFromOrderItem`). */
export function lineFromOrderItem(item: OrderItemDto & { readonly ipi?: { readonly status: string; readonly percentual?: string } }, key: string): EditorLine {
  const ipi: IpiRef =
    item.ipi?.status === "estimated" && item.ipi.percentual !== undefined
      ? { status: "rate", percentual: item.ipi.percentual }
      : item.ipi?.status === "tariff"
        ? { status: "tariff" }
        : item.ipi?.status === "exempt"
          ? { status: "exempt" }
          : { status: "unavailable" };
  return {
    key,
    productCode: item.productCode,
    description: item.productDescription,
    unit: item.unit,
    quantityText: item.quantity.replace(".", ","),
    discountText: discountTextOf(item.discountPercent),
    price: priceFromOrderItem(item),
    ipi,
  };
}

/** Missing or inconsistent price data is treated as "no price", never as a fabricated value. */
function resolvedPriceOf(price: ListPriceContext): ResolvedPrice {
  if (price.state === "none") return { state: "none", reason: price.noPriceReason, tableCode: price.tableCode, versionId: price.versionId };
  return { state: price.state, unitPrice: price.unitPrice, tableCode: price.tableCode, versionId: price.versionId };
}

export interface LinePreview {
  readonly key: string;
  /** Item built by the domain; `null` while the quantity or discount is invalid. */
  readonly item: OrderItem | null;
  readonly quantityProblem?: QuantityProblem;
  readonly discountProblem?: DiscountProblem;
}

export function previewLine(line: EditorLine, lineNo: number): LinePreview {
  const quantity = parseQuantityInput(line.quantityText);
  const discount = parseDiscountInput(line.discountText);
  if (!quantity.ok || !discount.ok) {
    return {
      key: line.key,
      item: null,
      ...(quantity.ok ? {} : { quantityProblem: quantity.problem }),
      ...(discount.ok ? {} : { discountProblem: discount.problem }),
    };
  }
  const price = resolvedPriceOf(line.price);
  const built = buildOrderItem({
    lineNo,
    product: { code: line.productCode, description: line.description, unit: line.unit },
    quantity: quantity.value,
    price,
    // A missing price has nothing to discount (P-09): the line keeps no discount.
    discountPercent: price.state === "none" ? "0" : discount.value,
  });
  if (!built.ok) return { key: line.key, item: null, quantityProblem: built.error };
  return { key: line.key, item: built.value };
}

export interface DraftPreview {
  readonly lines: readonly LinePreview[];
  readonly totals: OrderTotals;
  /** Total before discount and what the discounts take off. */
  readonly discounts: OrderDiscountSummary;
  /** Estimated IPI (D-D): display only. */
  readonly ipi: OrderIpi;
  /** Every line has a valid quantity and discount (required before saving). */
  readonly valid: boolean;
}

/** `ipiFree`: the operation is a Zona Franca TOP, where Sankhya zeroes the IPI (owner 2026-12-01): the estimate shows IPI zero. */
export function previewDraft(lines: readonly EditorLine[], options: { ipiFree?: boolean } = {}): DraftPreview {
  const previews = lines.map((line, index) => previewLine(line, index + 1));
  const items = previews.flatMap((p) => (p.item ? [p.item] : []));
  const totals = computeOrderTotals(items);
  const ipi = computeOrderIpiFromRefs(
    previews.flatMap((p, index) =>
      p.item ? [{ lineNetTotal: p.item.estimatedLineTotal, ref: options.ipiFree === true ? ({ status: "exempt" } as IpiRef) : (lines[index]?.ipi ?? ({ status: "unavailable" } as IpiRef)) }] : [],
    ),
    totals.estimatedTotal,
  );
  return {
    lines: previews,
    totals,
    discounts: computeDiscountSummary(items),
    ipi,
    valid: previews.every((p) => p.item !== null),
  };
}

/** Per-line display amounts: the list subtotal, the amount the discount takes off, and the final line total. Domain math only. */
export interface LineAmounts {
  readonly subtotal: string | null;
  readonly discountAmount: string | null;
  readonly lineTotal: string | null;
}

export function lineAmountsOf(preview: LinePreview): LineAmounts {
  const item = preview.item;
  if (!item || item.unitListPrice === null || item.estimatedLineTotal === null) {
    return { subtotal: null, discountAmount: null, lineTotal: null };
  }
  const subtotal = computeLineTotal(item.quantity, item.unitListPrice);
  return { subtotal, discountAmount: subtractTotals(subtotal, item.estimatedLineTotal), lineTotal: item.estimatedLineTotal };
}

/** Body items of `POST /orders`: product, quantity and, when there is one, the discount percentage. */
export function toRequestItems(lines: readonly EditorLine[]): OrderItemInput[] {
  return lines.flatMap((line) => {
    const quantity = parseQuantityInput(line.quantityText);
    if (!quantity.ok) return [];
    const discount = parseDiscountInput(line.discountText);
    const hasDiscount = discount.ok && discount.value !== "0" && line.price.state !== "none";
    return [{ productCode: line.productCode, quantity: quantity.value, ...(hasDiscount ? { discountPercent: discount.value } : {}) }];
  });
}

/**
 * Sets the discount text of the lines that `match` and that have a price to discount (a missing price is never
 * discounted, P-09). Returns the new lines and how many were changed. The percentage is validated by the caller
 * (`parseDiscountInput`); this is the same UI-level iteration used for both mass apply (`match = () => true`) and
 * group/subset apply (`match` over a selected set of keys) — mirrors `apps/web/src/lib/order-draft.ts`.
 */
export function applyDiscount(
  lines: readonly EditorLine[],
  discountText: string,
  match: (line: EditorLine) => boolean,
): { lines: EditorLine[]; applied: number } {
  let applied = 0;
  const next = lines.map((line) => {
    if (!match(line) || line.price.state === "none") return line;
    applied += 1;
    return { ...line, discountText };
  });
  return { lines: next, applied };
}

/**
 * Catalog-group discount (MOB-4a): buckets cart lines by product `groupCode`/`groupName` and applies one
 * percentage per group in a single action — mirrors `apps/web`'s `GroupDiscountDialog`
 * (`apps/web/src/components/discount-dialogs.tsx`) exactly in behavior, not layout. A line added from the
 * catalog already knows its group (`lineFromProduct`); a line reopened from a saved draft
 * (`lineFromOrderItem`) does not, so a `lookup` (fetched by the UI, one product read per distinct code) fills
 * it in while it is otherwise unknown.
 */

/** A product with no catalog group buckets under this key, distinct from an unresolved/unknown group (`null`). */
export const NO_GROUP_KEY = "none";

/** The line's own group when known, otherwise the given lookup; `undefined` when neither knows it yet. */
export function groupOfLine(line: EditorLine, lookup: ReadonlyMap<number, LineGroup>): LineGroup | undefined {
  return line.group ?? lookup.get(line.productCode);
}

/** `null` = still unknown (not looked up yet); `NO_GROUP_KEY` = known to have no group; otherwise the group code. */
export function groupKeyOf(group: LineGroup | undefined): string | null {
  if (group === undefined) return null;
  return group.code === null ? NO_GROUP_KEY : String(group.code);
}

export interface GroupRow {
  readonly key: string;
  readonly name: string;
  readonly count: number;
}

/**
 * One row per catalog group present in the cart (lines whose group is still unknown are left out, never
 * guessed at). Sorted by name, pt-BR collation, mirroring web's row ordering.
 */
export function groupRowsOf(lines: readonly EditorLine[], lookup: ReadonlyMap<number, LineGroup>): GroupRow[] {
  const byKey = new Map<string, GroupRow>();
  for (const line of lines) {
    const group = groupOfLine(line, lookup);
    if (group === undefined) continue;
    const key = groupKeyOf(group) as string;
    const name = group.code === null ? "Sem grupo" : (group.name ?? `Grupo ${group.code}`);
    const existing = byKey.get(key);
    byKey.set(key, { key, name, count: (existing?.count ?? 0) + 1 });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

/**
 * Applies one stored discount text per group `key` (as produced by `groupKeyOf`), in the given order — the
 * exact same per-line iteration as `applyDiscount` (no duplicated discount math), run once per group. A group
 * left out of `entries` is not touched.
 */
export function applyGroupDiscounts(
  lines: readonly EditorLine[],
  entries: readonly { key: string; discountText: string }[],
  keyOfLine: (line: EditorLine) => string | null,
): { lines: EditorLine[]; applied: number } {
  let next = [...lines];
  let applied = 0;
  for (const entry of entries) {
    const result = applyDiscount(next, entry.discountText, (line) => keyOfLine(line) === entry.key);
    next = result.lines;
    applied += result.applied;
  }
  return { lines: next, applied };
}

/**
 * Whether a line in this price state may be drafted under the installation configuration. Uses the domain rule
 * (`isLineOrderable`) with the two settings the order-entry configuration exposes; the server result is authoritative.
 */
export function isLinePriceOrderable(
  state: ListPriceContext["state"],
  config: { sales: { orderBehavior: { allowDraftWithoutPrice: boolean } }; products: { productWithoutPrice: { orderable: boolean } } },
): boolean {
  return isLineOrderable(state, config as Parameters<typeof isLineOrderable>[1]);
}

/** The reasons of `sendBlocks` the server also sends as issue codes (08d3460); the contract enum of issue codes does not list the last two yet. */
type SendBlockCode = "product_unavailable" | "product_inactive";
const issueMessages: Record<DraftIssueCode | SendBlockCode, string> = {
  installation_not_enabled: "A instalação ainda não está habilitada para pedidos.",
  status_not_editable: "Este pedido não pode mais ser editado.",
  invalid_line_number: "Numeração de itens inválida.",
  duplicate_line_number: "Numeração de itens duplicada.",
  invalid_quantity: "Quantidade inválida.",
  invalid_quantity_step: "Quantidade fora do múltiplo permitido para este produto.",
  invalid_discount: "Desconto inválido.",
  price_state_inconsistent: "Preço inconsistente. Recarregue e tente novamente.",
  price_reference_missing: "Preço sem tabela de referência. Recarregue e tente novamente.",
  line_total_mismatch: "Total do item divergente do calculado. Recarregue e tente novamente.",
  line_not_orderable: "Este item não pode ser pedido sem preço nesta instalação.",
  product_without_price: "Produto sem preço",
  product_without_mobility: "Produto sem mobilidade",
  product_unavailable: "Produto indisponível",
  product_inactive: "Produto inativo",
  product_unknown: "Produto não encontrado.",
  product_not_sellable: "Produto indisponível para venda.",
  negotiation_type_not_configured: "Tipo de negociação não configurado nesta instalação.",
  order_top_not_eligible: "Tipo de operação não permitido nesta instalação.",
  carrier_unknown: "Transportadora inválida ou inativa.",
  order_total_mismatch: "Total do pedido divergente do calculado. Recarregue e tente novamente.",
  order_total_out_of_range: "O total do pedido excede o limite permitido.",
};

const ITEM_PATH = /^items\[(\d+)\]/;

/** "items[2]" + code -> "Item 3: ...". Unknown codes fall back to the (user-safe) server message. */
export function describeIssue(issue: { path: string; code: string; message?: string }): string {
  // Stale rules on the device: the server's refusal is shown with the exact owner text, never with a technical prefix.
  if (issue.code === "discount_above_limit") return DISCOUNT_ABOVE_LIMIT_MESSAGE;
  const text = (issueMessages as Record<string, string | undefined>)[issue.code] ?? issue.message ?? "Dado inválido.";
  const match = ITEM_PATH.exec(issue.path);
  return match ? `Item ${Number(match[1]) + 1}: ${text}` : text;
}

export interface CartSummary {
  /** Lines in the cart, valid or not. */
  readonly lineCount: number;
  /** Sum of the valid quantities per unit; units are never mixed into one number. */
  readonly quantities: readonly { unit: string; quantity: string }[];
  /** Lines whose quantity is still invalid (and so left out of the quantities and the total). */
  readonly invalidLineCount: number;
}

export function summarizeCart(lines: readonly EditorLine[], previews: readonly LinePreview[]): CartSummary {
  const byUnit = new Map<string, string[]>();
  let invalid = 0;
  lines.forEach((line, index) => {
    const item = previews[index]?.item;
    if (!item) {
      invalid += 1;
      return;
    }
    const list = byUnit.get(line.unit) ?? [];
    list.push(item.quantity);
    byUnit.set(line.unit, list);
  });
  return {
    lineCount: lines.length,
    quantities: [...byUnit.entries()].map(([unit, list]) => ({ unit, quantity: sumQuantities(list) })),
    invalidLineCount: invalid,
  };
}
