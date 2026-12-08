import type { MyPortfolio } from "@salesforce/contracts";
import { callApi, type ApiClient } from "./api";

/**
 * The seller's own "Carteira" (`GET /portfolio/mine`; the server limits it to the caller's seller codes and refuses other
 * profiles). Online only and held in memory by the screen: never written to the device and never part of the sync.
 */
export interface PortfolioPort {
  mine(): Promise<MyPortfolio>;
}

export function createPortfolioPort(api: ApiClient): PortfolioPort {
  return { mine: () => callApi(() => api.GET("/portfolio/mine")) };
}
