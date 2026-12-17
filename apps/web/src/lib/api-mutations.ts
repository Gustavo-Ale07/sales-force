import type { ApiSchema } from "@salesforce/contracts/client";
import { callApi, type ApiClient } from "./api";

/** Order writes. Prices and totals are always recomputed by the server; the client sends product and quantity only. */

export type CreateOrderBody = ApiSchema<"CreateOrderRequest">;
export type ReplaceOrderBody = ApiSchema<"ReplaceOrderRequest">;

export function createOrder(api: ApiClient, body: CreateOrderBody) {
  return callApi(() => api.POST("/orders", { body }));
}

export function replaceOrder(api: ApiClient, id: string, body: ReplaceOrderBody) {
  return callApi(() => api.PUT("/orders/{id}", { params: { path: { id } }, body }));
}

export type EditOrderBody = ApiSchema<"EditOrderRequest">;

/** EDIT-1: edits an order already sent to Sankhya; answers 200 with the order `queued` for the worker. */
export function editOrder(api: ApiClient, id: string, body: EditOrderBody) {
  return callApi(() => api.POST("/orders/{id}/edit", { params: { path: { id } }, body }));
}

export type ResolvePriceReviewBody = ApiSchema<"ResolvePriceReviewRequest">;

/** P-09: accept or refuse each changed price; the server prices again and validates as a normal edit. */
export function resolveOrderPriceReview(api: ApiClient, id: string, body: ResolvePriceReviewBody) {
  return callApi(() => api.POST("/orders/{id}/price-review", { params: { path: { id } }, body }));
}

/** D-Y: physical deletion of a quote/order that never reached Sankhya (204, no body). */
export function deleteOrder(api: ApiClient, id: string) {
  return callApi(() => api.DELETE("/orders/{id}", { params: { path: { id } } }));
}

/** D-U (a): a quote that never reached Sankhya becomes an order in place (same record, order TOP). */
export function convertQuote(api: ApiClient, id: string, body: ApiSchema<"ConvertQuoteRequest">) {
  return callApi(() => api.POST("/orders/{id}/convert", { params: { path: { id } }, body }));
}

/** Always ends in `erp_submission_disabled` (409) until the ERP write-safety gates close. Never treated as success. */
export function submitOrder(api: ApiClient, id: string) {
  return callApi(() => api.POST("/orders/{id}/submit", { params: { path: { id } } }));
}

/** "Verificar agora": re-queues the ambiguous delivery on the same record; the worker asks Sankhya by origin first. */
export function verifyOrderDelivery(api: ApiClient, id: string) {
  return callApi(() => api.POST("/orders/{id}/verify-delivery", { params: { path: { id } } }));
}

export type UpdateDiscountLimitsBody = ApiSchema<"UpdateDiscountLimitsRequest">;

/** W-39: replaces the three discount limits (admin only; the server re-checks the role). */
export function updateDiscountLimits(api: ApiClient, body: UpdateDiscountLimitsBody) {
  return callApi(() => api.PUT("/discount-limits", { body }));
}

export function updateForceSettings(api: ApiClient, body: ApiSchema<"UpdateForceSettingsRequest">) {
  return callApi(() => api.PUT("/force-config", { body }));
}

/** `kind: null` turns the day back into a normal one. */
export function setDayOff(api: ApiClient, day: string, kind: ApiSchema<"SetDayOffRequest">["kind"]) {
  return callApi(() => api.PUT("/management/days-off/{day}", { params: { path: { day } }, body: { kind } }));
}

export function updateOutsideForceSellers(api: ApiClient, body: ApiSchema<"UpdateCommissionOutsideSellersRequest">) {
  return callApi(() => api.PUT("/force-config/commission-outside-sellers", { body }));
}

export function updateMinimumOrderAction(api: ApiClient, negotiationAction: ApiSchema<"UpdateMinimumOrderActionRequest">["negotiationAction"]) {
  return callApi(() => api.PUT("/minimum-order/negotiation-action", { body: { negotiationAction } }));
}

export function createMinimumOrderRule(api: ApiClient, body: ApiSchema<"CreateMinimumOrderRuleRequest">) {
  return callApi(() => api.POST("/minimum-order/rules", { body }));
}

export function updateMinimumOrderRule(api: ApiClient, id: string, body: ApiSchema<"UpdateMinimumOrderRuleRequest">) {
  return callApi(() => api.PUT("/minimum-order/rules/{id}", { params: { path: { id } }, body }));
}

export function deleteMinimumOrderRule(api: ApiClient, id: string) {
  return callApi(() => api.DELETE("/minimum-order/rules/{id}", { params: { path: { id } } }));
}

export function createSellerDiscountRule(api: ApiClient, body: ApiSchema<"CreateSellerDiscountRuleRequest">) {
  return callApi(() => api.POST("/seller-discount-rules", { body }));
}

export function updateSellerDiscountRule(api: ApiClient, id: string, maxPercent: string) {
  return callApi(() => api.PUT("/seller-discount-rules/{id}", { params: { path: { id } }, body: { maxPercent } }));
}

export function deleteSellerDiscountRule(api: ApiClient, id: string) {
  return callApi(() => api.DELETE("/seller-discount-rules/{id}", { params: { path: { id } } }));
}

/** W-20: decide a pending discount request. Online only; the server re-checks the level pool and the state. */
export function approveApproval(api: ApiClient, id: string, comment: string | undefined) {
  return callApi(() => api.POST("/approvals/{id}/approve", { params: { path: { id } }, body: comment ? { comment } : {} }));
}

export function rejectApproval(api: ApiClient, id: string, comment: string) {
  return callApi(() => api.POST("/approvals/{id}/reject", { params: { path: { id } }, body: { comment } }));
}

export type PutProfilePhotoBody = ApiSchema<"PutProfilePhotoRequest">;

/** Own profile photo: the server validates magic bytes, size and crop, and always stores a square WebP. */
export function putProfilePhoto(api: ApiClient, body: PutProfilePhotoBody) {
  return callApi(() => api.PUT("/me/photo", { body }));
}

export function deleteProfilePhoto(api: ApiClient) {
  return callApi(() => api.DELETE("/me/photo"));
}

/** SHARE-1: generates a one-use order link; the token comes back in this response only. */
export function createCustomerShareLink(api: ApiClient, customerCode: number) {
  return callApi(() => api.POST("/customers/{code}/share-links", { params: { path: { code: customerCode } } }));
}

/** SHARE-1 "itens de sempre": same link, but the page opens with the customer's usual items in the cart. */
export function createCustomerUsualShareLink(api: ApiClient, customerCode: number) {
  return callApi(() => api.POST("/customers/{code}/share-links/usual", { params: { path: { code: customerCode } } }));
}

export function revokeShareLink(api: ApiClient, id: string) {
  return callApi(() => api.POST("/share-links/{id}/revoke", { params: { path: { id } } }));
}

export const ERP_SUBMISSION_DISABLED = "erp_submission_disabled";

export type ResolveProductsBody = ApiSchema<"ResolveProductsRequest">;

/** Read-only batch lookup of pasted identifiers (a POST only because the list does not fit a query string). */
export function resolveProducts(api: ApiClient, body: ResolveProductsBody) {
  return callApi(() => api.POST("/product-resolutions", { body }));
}

/** Recurring order templates: product + quantity only. Prices are always resolved by the server when a template is used. */

export type CreateOrderTemplateBody = ApiSchema<"CreateOrderTemplateRequest">;
export type ReplaceOrderTemplateBody = ApiSchema<"ReplaceOrderTemplateRequest">;
export type UseOrderTemplateBody = ApiSchema<"UseOrderTemplateRequest">;

export function createOrderTemplate(api: ApiClient, customerCode: number, body: CreateOrderTemplateBody) {
  return callApi(() => api.POST("/customers/{code}/order-templates", { params: { path: { code: customerCode } }, body }));
}

export function replaceOrderTemplate(api: ApiClient, id: string, body: ReplaceOrderTemplateBody) {
  return callApi(() => api.PUT("/order-templates/{id}", { params: { path: { id } }, body }));
}

export function deleteOrderTemplate(api: ApiClient, id: string) {
  return callApi(() => api.DELETE("/order-templates/{id}", { params: { path: { id } } }));
}

export function createOrderFromTemplate(api: ApiClient, id: string, body: UseOrderTemplateBody) {
  return callApi(() => api.POST("/order-templates/{id}/use", { params: { path: { id } }, body }));
}

export const TEMPLATE_NAME_TAKEN = "template_name_taken";
export const TEMPLATE_LIMIT_REACHED = "template_limit_reached";
export const TEMPLATE_NO_USABLE_LINES = "no_usable_lines";

/**
 * "Repetir último pedido": a brand-new, independent draft from the customer's most recent order
 * recorded in Sales Force (never Sankhya/ERP history, which is not mirrored here). Only product + quantity are
 * copied; prices are always resolved by the server. Shares its `no_usable_lines` conflict with order templates
 * (same `skippedLines` shape, same classification), so it reuses `TEMPLATE_NO_USABLE_LINES` rather than a duplicate
 * constant.
 */
export type RepeatLastOrderBody = ApiSchema<"RepeatLastOrderRequest">;

export function repeatLastOrder(api: ApiClient, customerCode: number, body: RepeatLastOrderBody) {
  return callApi(() => api.POST("/customers/{code}/orders/repeat-last", { params: { path: { code: customerCode } }, body }));
}

/** 409: the customer has no previous order recorded in Sales Force at all (an expected empty state, not a system error). */
export const NO_PREVIOUS_ORDER = "no_previous_order";

/**
 * "Duplicar como pedido" (D-B): a new, independent draft with the default order TOP from a quotation (an order with the
 * quotation TOP). Same response shape as "Repetir último pedido": the draft plus the lines left out.
 */
export type DuplicateAsOrderBody = ApiSchema<"DuplicateAsOrderRequest">;

export function duplicateAsOrder(api: ApiClient, id: string, body: DuplicateAsOrderBody) {
  return callApi(() => api.POST("/orders/{id}/duplicate-as-order", { params: { path: { id } }, body }));
}

/** 409 reasons of `duplicate-as-order` (besides `no_usable_lines`, shared with templates). */
export const NOT_A_QUOTATION = "not_a_quotation";
export const ORDER_TOP_NOT_CONFIGURED = "order_top_not_configured";

/** D-AP / D-AR: customer writes. The server decides whether they are released (`general.clientEditEnabled` / `clientCreationEnabled`). */
export function updateCustomer(api: ApiClient, code: number, body: ApiSchema<"UpdateCustomerRequest">) {
  return callApi(() => api.PATCH("/customers/{code}", { params: { path: { code } }, body }));
}

/** PRICEVER-1: both null = back to "Vigente"; `expectedVersion` is the stored choice's version, or null. */
export function updateCustomerPriceVersion(api: ApiClient, code: number, body: ApiSchema<"UpdateCustomerPriceVersionRequest">) {
  return callApi(() => api.PUT("/customers/{code}/price-version", { params: { path: { code } }, body }));
}

export function createCustomer(api: ApiClient, body: ApiSchema<"CreateCustomerRequest">) {
  return callApi(() => api.POST("/customers", { body }));
}

/** Manager/admin: seller of a customer still pending delivery that has none; the server sends it again. */
export function setRegistrationSeller(api: ApiClient, registrationId: string, sellerCode: number) {
  return callApi(() => api.PUT("/customers/registrations/{registrationId}/seller", { params: { path: { registrationId } }, body: { sellerCode } }));
}

/** D-AB B3: asks the worker to read Sankhya now. The API only records the request. */
export function startSyncRefresh(api: ApiClient) {
  return callApi(() => api.POST("/sync/refresh"));
}

/** "Enviar para o cliente": a read-only link (7 days) to the PDF of a saved order; the server builds the document. Nothing goes to Sankhya. */
export function createOrderPreviewLink(api: ApiClient, id: string) {
  return callApi(() => api.POST("/orders/{id}/preview-link", { params: { path: { id } } }));
}
