import { Controller, Inject, Req } from '@nestjs/common';
import { API_BASE_PATH, routes, type TrackingView } from '@salesforce/contracts';
import type { FastifyRequest } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { OrderTrackingService } from './order-tracking.service.js';

/**
 * Public surface (`auth: 'public'`): authorised by the tracking code alone. No session, no cookie, no CurrentUser. The code is a
 * bearer secret: the request path is masked in logs, and the code is never echoed or audited.
 */
@Controller(API_BASE_PATH)
export class PublicTrackingController {
  constructor(@Inject(OrderTrackingService) private readonly tracking: OrderTrackingService) {}

  @ApiRoute(routes.getPublicTracking)
  view(
    @Contract() contract: RequestContract<typeof routes.getPublicTracking>,
    @Req() request: FastifyRequest,
  ): Promise<TrackingView> {
    return this.tracking.view(contract.params.code, request.ip);
  }
}
