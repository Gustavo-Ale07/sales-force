import type { OwnerView, OwnerViewAccess } from "@salesforce/contracts";
import { callApi, type ApiClient } from "./api";

/**
 * "Visão do dono": a permission per person, checked by the server on every call. Online only: the figures live in the screen's
 * memory and are never written to the device nor part of the sync.
 */
export interface OwnerViewPort {
  access(): Promise<OwnerViewAccess>;
  view(): Promise<OwnerView>;
  /** The 7h summary of the signed-in person. */
  setDigest(enabled: boolean): Promise<OwnerViewAccess>;
}

export function createOwnerViewPort(api: ApiClient): OwnerViewPort {
  return {
    access: () => callApi(() => api.GET("/owner-view/access")),
    view: () => callApi(() => api.GET("/owner-view")),
    setDigest: (enabled) => callApi(() => api.PUT("/owner-view/digest", { body: { enabled } })),
  };
}

const WEEKDAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "2030-03-14" -> "Quinta, 14 de março de 2030" (a calendar date: no time zone shift). */
export function longDate(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()]}, ${date} de ${MONTHS[month - 1]} de ${year}`;
}

/** Instant of the last reading -> "11:37", on the device's clock. */
export function clockTime(instant: string): string {
  const at = new Date(instant);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

export const fullDate = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
