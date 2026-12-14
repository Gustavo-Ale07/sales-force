import type { ApiSchema } from "@salesforce/contracts/client";
import { API_BASE_PATH, ApiRequestError, toApiRequestError } from "./api";

/**
 * Public order tracking (`/acompanhar`): no login, no server code, no cookies. Plain `fetch` with `credentials: "omit"`,
 * no referrer, never cached. The code is authority: it lives only in the URL and in these calls, never in web storage
 * or logs.
 */

export type TrackingView = ApiSchema<"TrackingView">;
export type TrackingStep = TrackingView["steps"][number];

const TRACKING_BASE = `${API_BASE_PATH}/public/tracking`;

export async function fetchTracking(code: string): Promise<TrackingView> {
  let response: Response;
  try {
    response = await globalThis.fetch(`${window.location.origin}${TRACKING_BASE}/${encodeURIComponent(code)}`, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" },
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
  const view = body as Partial<TrackingView> | undefined;
  if (!view || !Array.isArray(view.steps) || !Array.isArray(view.history)) {
    throw new ApiRequestError({ status: 0, message: "Resposta inesperada do servidor." });
  }
  return view as TrackingView;
}

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** `dd/mm/aaaa HH:mm` in the browser's time zone. */
export function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dateTime.format(date).replace(",", "");
}

/** `YYYY-MM-DD` to `dd/mm/aaaa`, without time-zone shifts. */
export function formatOrderDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return year && month && day ? `${day}/${month}/${year}` : isoDate;
}
