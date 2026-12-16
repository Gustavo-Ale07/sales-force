import { Controller, Inject, Req, Res } from '@nestjs/common';
import { API_BASE_PATH, routes, type OrderPreviewLink } from '@salesforce/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { OrderPreviewService } from './order-preview.service.js';

/** Seller side (session): creates the link of an order. No body. */
@Controller(API_BASE_PATH)
export class OrderPreviewController {
  constructor(@Inject(OrderPreviewService) private readonly preview: OrderPreviewService) {}

  @ApiRoute(routes.createOrderPreviewLink)
  create(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.createOrderPreviewLink>): Promise<OrderPreviewLink> {
    return this.preview.create(user, contract.params.id);
  }
}

/** Public (token alone, no cookie): the PDF. The token is never logged (the path is masked). */
@Controller(API_BASE_PATH)
export class PublicOrderPreviewController {
  constructor(@Inject(OrderPreviewService) private readonly preview: OrderPreviewService) {}

  @ApiRoute(routes.getPublicOrderPreview)
  async read(@Contract() contract: RequestContract<typeof routes.getPublicOrderPreview>, @Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const pdf = await this.preview.pdf(contract.params.token, request.ip);
    void reply
      .status(200)
      .header('content-type', 'application/pdf')
      .header('content-disposition', 'inline; filename="pedido-nao-confirmado.pdf"')
      .header('x-robots-tag', 'noindex, nofollow')
      .header('referrer-policy', 'no-referrer')
      .header('cache-control', 'no-store')
      .send(pdf);
  }
}
