import type { ApiSchema } from "@salesforce/contracts/client";
import { queryOptions } from "@tanstack/react-query";
import { callApi, type ApiClient } from "./api";
import { isZeroAmount, shortMoney } from "./management";

/**
 * "Visão do dono": a permission per person, checked by the server on every call. The figures need the network and are not
 * kept: no offline copy, and the cache entry is dropped as soon as no screen is showing it.
 */

export type OwnerView = ApiSchema<"OwnerView">;

export const ownerViewKeys = {
  access: ["owner-view", "access"] as const,
  view: ["owner-view", "figures"] as const,
  accounts: ["owner-view", "accounts"] as const,
};

export function ownerAccessQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: ownerViewKeys.access,
    queryFn: () => callApi(() => api.GET("/owner-view/access")),
    networkMode: "always",
  });
}

export function ownerViewQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: ownerViewKeys.view,
    queryFn: () => callApi(() => api.GET("/owner-view")),
    networkMode: "always",
    staleTime: 0,
    gcTime: 0,
  });
}

export function ownerAccountsQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: ownerViewKeys.accounts,
    queryFn: () => callApi(() => api.GET("/owner-view/accounts")),
  });
}

/** Summarized value; here zero is a real figure, not a missing one. */
export const ownerMoney = (value: string): string => (isZeroAmount(value) ? "R$ 0" : shortMoney(value));

/** "2026-12-17" -> "Quinta, 17 de dezembro de 2026". */
export function longDate(day: string): string {
  const text = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${day}T12:00:00Z`))
    .replace("-feira", "");
  return text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
}

/** Instant of the last reading -> "11:37". */
export const clockTime = (instant: string): string => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(new Date(instant));

export const fullDate = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
