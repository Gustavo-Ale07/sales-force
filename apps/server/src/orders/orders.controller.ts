import { Controller, Inject, Res } from '@nestjs/common';
import {
  API_BASE_PATH,
  routes,
  type CustomerOrderHabits,
  type OrderDetail,
  type OrderFilterOptions,
  type OrderPriceReview,
  type OrderRefreshAccepted,
  type OrdersResponse,
  type RepeatLastOrderResponse,
} from '@salesforce/contracts';
import type { FastifyReply } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { OrdersService } from './orders.service.js';
import { OrderPriceReviewService } from './price-review.service.js';

@Controller(API_BASE_PATH)
export class OrdersController {
  constructor(
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(OrderPriceReviewService) private readonly priceReviews: OrderPriceReviewService,
  ) {}

  @ApiRoute(routes.listOrders)
  list(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.listOrders>,
  ): Promise<OrdersResponse> {
    return this.orders.list(user, contract.query);
  }

  @ApiRoute(routes.listOrderFilterOptions)
  filterOptions(@CurrentUserParam() user: CurrentUser): Promise<OrderFilterOptions> {
    return this.orders.filterOptions(user);
  }

  @ApiRoute(routes.createOrder)
  async create(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.createOrder>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<OrderDetail> {
    const { order, replayed } = await this.orders.create(user, contract.body);
    // 201 when created; 200 with the original order on a replay of the same request.
    if (replayed) void reply.status(200);
    return order;
  }

  @ApiRoute(routes.getOrder)
  get(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getOrder>,
  ): Promise<OrderDetail> {
    return this.orders.get(user, contract.params.id);
  }

  /** RT-1: asks the worker to re-read this order from the ERP now; 202, never waits for Sankhya. */
  @ApiRoute(routes.refreshOrder)
  refresh(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.refreshOrder>,
  ): Promise<OrderRefreshAccepted> {
    return this.orders.requestRefresh(user, contract.params.id);
  }

  @ApiRoute(routes.getOrderPriceReview)
  priceReview(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.getOrderPriceReview>): Promise<OrderPriceReview> {
    return this.priceReviews.review(user, contract.params.id);
  }

  @ApiRoute(routes.resolveOrderPriceReview)
  resolvePriceReview(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.resolveOrderPriceReview>): Promise<OrderDetail> {
    return this.priceReviews.resolve(user, contract.params.id, contract.body);
  }

  @ApiRoute(routes.replaceOrder)
  replace(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.replaceOrder>,
  ): Promise<OrderDetail> {
    return this.orders.replace(user, contract.params.id, contract.body);
  }

  @ApiRoute(routes.editOrder)
  edit(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.editOrder>,
  ): Promise<OrderDetail> {
    return this.orders.edit(user, contract.params.id, contract.body);
  }

  @ApiRoute(routes.deleteOrder)
  remove(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.deleteOrder>,
  ): Promise<void> {
    return this.orders.remove(user, contract.params.id);
  }

  @ApiRoute(routes.convertQuote)
  convert(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.convertQuote>,
  ): Promise<OrderDetail> {
    return this.orders.convertQuote(user, contract.params.id, contract.body);
  }

  /** Awaiting approval (200), `discount_blocked` or `erp_submission_disabled` (409): see `OrdersService.submit`. */
  @ApiRoute(routes.submitOrder)
  submit(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.submitOrder>,
  ): Promise<OrderDetail> {
    return this.orders.submit(user, contract.params.id);
  }

  /** "Verificar agora" for an order in `unknown`; 429 when asked again within 60 s. */
  @ApiRoute(routes.verifyOrderDelivery)
  verifyDelivery(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.verifyOrderDelivery>,
  ): Promise<OrderDetail> {
    return this.orders.verifyDelivery(user, contract.params.id);
  }

  @ApiRoute(routes.duplicateAsOrder)
  async duplicateAsOrder(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.duplicateAsOrder>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RepeatLastOrderResponse> {
    const { result, replayed } = await this.orders.duplicateAsOrder(user, contract.params.id, contract.body);
    // 201 when created; 200 with the original draft on a replay of the same request.
    if (replayed) void reply.status(200);
    return result;
  }

  @ApiRoute(routes.getCustomerOrderHabits)
  orderHabits(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getCustomerOrderHabits>,
  ): Promise<CustomerOrderHabits> {
    return this.orders.orderHabits(user, contract.params.code);
  }

  @ApiRoute(routes.repeatLastOrder)
  async repeatLast(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.repeatLastOrder>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<RepeatLastOrderResponse> {
    const { result, replayed } = await this.orders.repeatLast(user, contract.params.code, contract.body);
    // 201 when created; 200 with the original draft on a replay of the same request.
    if (replayed) void reply.status(200);
    return result;
  }
}
