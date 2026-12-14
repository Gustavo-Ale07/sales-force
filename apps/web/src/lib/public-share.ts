import type { ApiSchema } from "@salesforce/contracts/client";
import {
  computeLineTotal,
  computeOrderIpiFromRefs,
  sumTotals,
  type IpiRef,
  type OrderIpi,
} from "@salesforce/domain";
import { API_BASE_PATH, ApiRequestError, toApiRequestError } from "./api";
import { parseQuantityInput } from "./order-draft";

/**
 * Public customer page (SHARE-1). The only web surface with no login and no server code: plain `fetch`, no cookies
 * (`credentials: "omit"`), no `X-Server-Code`, no referrer, never cached. The token is authority: it lives only in the
 * URL and in these calls, never in web storage, logs or telemetry.
 */

export type SharePage = ApiSchema<"ShareLinkPage">;
export type ShareProduct = ApiSchema<"ShareProduct">;
export type ShareIssue = { path: string; code: string; message?: string };

const SHARE_BASE = `${API_BASE_PATH}/public/share`;

export const SHARE_NOTES_MAX_LENGTH = 500;

export function shareImageUrl(token: string, code: number): string {
  return `${window.location.origin}${SHARE_BASE}/${encodeURIComponent(token)}/products/${code}/image`;
}

async function shareFetch(token: string, suffix: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<unknown> {
  let response: Response;
  try {
    response = await globalThis.fetch(`${window.location.origin}${SHARE_BASE}/${encodeURIComponent(token)}${suffix}`, {
      method: init.method,
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json", ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    throw new ApiRequestError({ status: 0, message: "Sem conexão com o servidor." });
  }
  const text = await response.text().catch(() => "");
  let body: unknown;
  try {
    body = text === "" ? undefined : (JSON.parse(text) as unknown);
  } catch {
    body = undefined;
  }
  if (!response.ok) throw toApiRequestError(response, body);
  return body;
}

export async function fetchSharePage(token: string): Promise<SharePage> {
  const body = (await shareFetch(token, "", { method: "GET" })) as Partial<SharePage> | undefined;
  if (!body || !Array.isArray(body.items)) throw new ApiRequestError({ status: 0, message: "Resposta inesperada do servidor." });
  return { ...(body as SharePage), groups: Array.isArray(body.groups) ? body.groups : [], cart: Array.isArray(body.cart) ? body.cart : [] };
}

/** "Itens de sempre": the cart a link opens with, limited to products the page lists, in the server order. */
export function initialShareCart(page: Pick<SharePage, "items" | "cart">): Cart {
  const known = new Set(page.items.map((item) => item.code));
  const cart = new Map<number, string>();
  for (const line of page.cart) if (known.has(line.productCode) && !cart.has(line.productCode)) cart.set(line.productCode, line.quantity);
  return cart;
}

/** Removes control characters from the notes, keeping line breaks and tabs. */
export function stripControlChars(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "");
}

export async function sendShareOrder(token: string, items: { productCode: number; quantity: string }[], notes: string, belowMinimumAccepted = false): Promise<void> {
  const trimmed = stripControlChars(notes).trim();
  await shareFetch(token, "/order", { method: "POST", body: { items, ...(trimmed === "" ? {} : { notes: trimmed }), belowMinimumAccepted } });
}

/* ---------- cart ---------- */

/** Cart quantities by product code, as typed (pt-BR "2,5"). Insertion order = order of the items sent. */
export type Cart = ReadonlyMap<number, string>;

export interface CartLine {
  product: ShareProduct;
  text: string;
  /** Canonical decimal quantity; `null` while the text is not a valid quantity on the product step. */
  quantity: string | null;
  /** Estimated line total (domain), `null` when the quantity is invalid. */
  total: string | null;
}

export interface CartView {
  lines: CartLine[];
  /** Lines with a valid quantity. */
  validCount: number;
  invalidCount: number;
  net: string;
  ipi: OrderIpi;
  /** Whether at least one line carries an estimated IPI amount (the breakdown is worth showing). */
  hasIpi: boolean;
}

const UNAVAILABLE: IpiRef = { status: "unavailable" };

export function viewCart(cart: Cart, products: ReadonlyMap<number, ShareProduct>): CartView {
  const lines: CartLine[] = [];
  for (const [code, text] of cart) {
    const product = products.get(code);
    if (!product) continue;
    const parsed = parseQuantityInput(text, product.quantityStep);
    const quantity = parsed.ok ? parsed.value : null;
    lines.push({ product, text, quantity, total: quantity === null ? null : computeLineTotal(quantity, product.unitPrice) });
  }
  const net = sumTotals(lines.flatMap((line) => (line.total === null ? [] : [line.total])));
  const ipi = computeOrderIpiFromRefs(
    lines.flatMap((line) => (line.total === null ? [] : [{ lineNetTotal: line.total, ref: (line.product.ipi as IpiRef | undefined) ?? UNAVAILABLE }])),
    net,
  );
  const validCount = lines.filter((line) => line.quantity !== null).length;
  return {
    lines,
    validCount,
    invalidCount: lines.length - validCount,
    net,
    ipi,
    hasIpi: ipi.lines.some((entry) => entry.status === "estimated"),
  };
}

/** Body items of the send, in cart order (the server issue path `items[n]` indexes this list). */
export function toShareItems(view: CartView): { productCode: number; quantity: string }[] {
  return view.lines.flatMap((line) => (line.quantity === null ? [] : [{ productCode: line.product.code, quantity: line.quantity }]));
}

/** `items[3].quantity` -> 3. */
export function issueItemIndex(path: string): number | null {
  const match = /^items\[(\d+)\]/.exec(path);
  return match ? Number(match[1]) : null;
}

/** Accent- and case-insensitive match of the search over description and code. */
export function matchesSearch(product: ShareProduct, query: string): boolean {
  const needle = fold(query);
  if (needle === "") return true;
  return fold(product.description).includes(needle) || String(product.code).includes(needle);
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}
