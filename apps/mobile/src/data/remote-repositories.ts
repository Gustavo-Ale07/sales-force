import { ApiRequestError, callApi, type ApiClient } from "./api";
import type { CustomerRepository, OrderRepository, ProductRepository, Repositories, ShareLinkRepository } from "./ports";

/**
 * Online adapters of the repository ports over the scoped read endpoints. The server decides which rows the
 * actor may see (P-21); nothing here filters by role. Prices are list prices as returned (P-09), never edited.
 */
export function createRemoteCustomerRepository(api: ApiClient): CustomerRepository {
  return {
    async list({ search, page, pageSize, filters }) {
      const body = await callApi(() =>
        api.GET("/customers", {
          params: {
            query: {
              search: search === "" ? undefined : search,
              page,
              pageSize,
              sort: "name",
              // One or several sellers (0 = no seller), as the site sends them.
              sellerCode: (filters?.sellerCodes?.length ?? 0) === 1 ? filters?.sellerCodes?.[0] : undefined,
              sellerCodes: (filters?.sellerCodes?.length ?? 0) > 1 ? filters?.sellerCodes?.join(",") : undefined,
              hasPriceTable: filters?.hasPriceTable === undefined ? undefined : filters.hasPriceTable ? "true" : "false",
            },
          },
        }),
      );
      return { items: body.items, page: body.page, pageSize: body.pageSize, total: body.total };
    },
    async get(code) {
      return callApi(() => api.GET("/customers/{code}", { params: { path: { code } } }));
    },
    async financial(code) {
      try {
        return await callApi(() => api.GET("/customers/{code}/financial", { params: { path: { code } } }));
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 404) return null;
        throw error;
      }
    },
  };
}

export function createRemoteProductRepository(api: ApiClient): ProductRepository {
  return {
    async list({ search, page, pageSize, customerCode }) {
      const body = await callApi(() =>
        api.GET("/products", {
          params: { query: { search: search === "" ? undefined : search, page, pageSize, sort: "description", ...(customerCode === undefined ? {} : { customerCode }) } },
        }),
      );
      return { items: body.items, page: body.page, pageSize: body.pageSize, total: body.total };
    },
    async get(code) {
      return callApi(() => api.GET("/products/{code}", { params: { path: { code }, query: {} } }));
    },
  };
}

/**
 * Draft order writes (MOB-4, online-only): the same `POST /orders` / `GET /order-entry/configuration` endpoints
 * the web app uses. Prices, totals and validation are always resolved server-side (P-09); this adapter sends
 * only product, quantity and discount percentage.
 */
export function createRemoteOrderRepository(api: ApiClient): OrderRepository {
  return {
    async getEntryConfiguration() {
      return callApi(() => api.GET("/order-entry/configuration"));
    },
    async create(request) {
      return callApi(() => api.POST("/orders", { body: request }));
    },
    async get(id) {
      return callApi(() => api.GET("/orders/{id}", { params: { path: { id } } }));
    },
    async replace(id, request) {
      return callApi(() => api.PUT("/orders/{id}", { params: { path: { id } }, body: request }));
    },
    async edit(id, request) {
      return callApi(() => api.POST("/orders/{id}/edit", { params: { path: { id } }, body: request }));
    },
    async duplicateAsOrder(id, request) {
      return callApi(() => api.POST("/orders/{id}/duplicate-as-order", { params: { path: { id } }, body: request }));
    },
    async convert(id, request) {
      return callApi(() => api.POST("/orders/{id}/convert", { params: { path: { id } }, body: request }));
    },
    async listCarriers() {
      return (await callApi(() => api.GET("/carriers"))).items;
    },
    async remove(id) {
      await callApi(() => api.DELETE("/orders/{id}", { params: { path: { id } } }));
    },
  };
}

/** SHARE-1 links of a customer: generate (token returned once, as `path`), list with state, revoke. Authorization is the server's. */
export function createRemoteShareLinkRepository(api: ApiClient): ShareLinkRepository {
  return {
    async create(customerCode, kind) {
      const params = { params: { path: { code: customerCode } } };
      const body = await callApi(() => (kind === "usual" ? api.POST("/customers/{code}/share-links/usual", params) : api.POST("/customers/{code}/share-links", params)));
      return { link: body.link, path: body.path };
    },
    async usualAvailable(customerCode) {
      return (await callApi(() => api.GET("/customers/{code}/usual-items", { params: { path: { code: customerCode } } }))).available;
    },
    async list(customerCode) {
      return (await callApi(() => api.GET("/customers/{code}/share-links", { params: { path: { code: customerCode } } }))).items;
    },
    async revoke(id) {
      return callApi(() => api.POST("/share-links/{id}/revoke", { params: { path: { id } } }));
    },
  };
}

export function createRemoteRepositories(api: ApiClient): Repositories {
  return {
    customers: createRemoteCustomerRepository(api),
    products: createRemoteProductRepository(api),
    orders: createRemoteOrderRepository(api),
  };
}
