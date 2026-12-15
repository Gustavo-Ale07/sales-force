import type { LoadingScreenStep } from "@salesforce/ui";
import { LOADING_SCREEN_STEP_LABELS } from "@salesforce/ui";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  customerPriceTablesQueryOptions,
  customersQueryOptions,
  orderEntryConfigurationQueryOptions,
  ordersQueryOptions,
  productsQueryOptions,
} from "./api-queries";
import type { ApiClient } from "./api";
import { useApi } from "./app-context";
import { describeApiError, type ErrorDescription } from "./error-message";
import { productImageSrc } from "../components/product-image";

/** Decision: the SPA fetches on demand, so the first-load stages are the real reads the Início and the shell need right after login (warm TanStack cache). */
type Loader = (queryClient: QueryClient, api: ApiClient) => Promise<void>;

function preloadImage(src: string): Promise<void> {
  return new Promise((resolve) => {
    const image = new Image();
    // A missing photo never blocks the start: it shows the placeholder later.
    image.onload = () => resolve();
    image.onerror = () => resolve();
    image.src = src;
  });
}

export const FIRST_LOAD_LOADERS: readonly Loader[] = [
  async (queryClient, api) => void (await queryClient.fetchQuery(customersQueryOptions(api, { page: 1, pageSize: 20 }))),
  async (queryClient, api) => void (await queryClient.fetchQuery(productsQueryOptions(api, { page: 1, pageSize: 20 }))),
  async (queryClient, api) => void (await queryClient.fetchQuery(customerPriceTablesQueryOptions(api))),
  async (queryClient, api) => void (await queryClient.fetchQuery(orderEntryConfigurationQueryOptions(api))),
  async (queryClient, api) => void (await queryClient.fetchQuery(ordersQueryOptions(api, { page: 1, pageSize: 20 }))),
  async (queryClient, api) => {
    const products = await queryClient.fetchQuery(productsQueryOptions(api, { page: 1, pageSize: 20 }));
    const sources = products.items
      .map((product) => (product.image ? productImageSrc(product.image, "thumb") : null))
      .filter((src): src is string => src !== null)
      .slice(0, 12);
    await Promise.all(sources.map(preloadImage));
  },
];

export interface FirstLoadState {
  percent: number;
  steps: LoadingScreenStep[];
  done: boolean;
  error: ErrorDescription | null;
  retry: () => void;
}

let completed = false;
/** Test hook: pretend the first load already ran. */
export function markFirstLoadCompleted(): void {
  completed = true;
}

/** Test hook: forget that the first load already ran in this page. */
export function resetFirstLoad(): void {
  completed = false;
}

/** Runs the stages in order; percent = finished stages / total (real, never animated). Runs once per page load. */
export function useFirstLoad(enabled: boolean, loaders: readonly Loader[] = FIRST_LOAD_LOADERS): FirstLoadState & { needed: boolean } {
  const api = useApi();
  const queryClient = useQueryClient();
  const [finished, setFinished] = useState(0);
  const [error, setError] = useState<ErrorDescription | null>(null);
  const [attempt, setAttempt] = useState(0);
  const needed = enabled && !completed;
  const startedAttempt = useRef(-1);

  useEffect(() => {
    if (!needed || startedAttempt.current === attempt) return;
    startedAttempt.current = attempt;
    let cancelled = false;
    void (async () => {
      for (let index = finished; index < loaders.length; index += 1) {
        try {
          await loaders[index]!(queryClient, api);
        } catch (failure) {
          if (!cancelled) setError(describeApiError(failure, "Não foi possível carregar seus dados"));
          return;
        }
        if (cancelled) return;
        setFinished(index + 1);
      }
      completed = true;
    })();
    return () => {
      cancelled = true;
      startedAttempt.current = -1;
    };
    // `finished` is read only to resume after an error.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed, attempt, queryClient, api, loaders]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((value) => value + 1);
  }, []);

  const total = loaders.length;
  const steps = loaders.map((_, index) => ({
    label: LOADING_SCREEN_STEP_LABELS[index] ?? `Etapa ${index + 1}`,
    state: index < finished ? ("done" as const) : index === finished && !error ? ("current" as const) : ("pending" as const),
  }));
  return { needed, percent: Math.round((finished / total) * 100), steps, done: finished >= total, error, retry };
}
