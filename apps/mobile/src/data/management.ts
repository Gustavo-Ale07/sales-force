import type { ManagementMonth } from "@salesforce/contracts";
import { callApi, type ApiClient } from "./api";

/**
 * The manager's "Gestão" panel (month view), `GET /management/month`. Online only and held in memory by the screen alone:
 * never written to the local database, secure store or any file, and never part of the sync (the server also refuses it to
 * every other profile; the app's tab is a convenience, not authorization).
 */
export interface ManagementPort {
  /** `month` is `YYYY-MM`; absent = the current month. */
  month(month?: string): Promise<ManagementMonth>;
}

export function createManagementPort(api: ApiClient): ManagementPort {
  return {
    month: (month) => callApi(() => api.GET("/management/month", { params: { query: month === undefined ? {} : { month } } })),
  };
}
