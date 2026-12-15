import { Controller, Inject, Req, Res } from '@nestjs/common';
import { API_BASE_PATH, routes, type OrderPreviewLink } from '@salesforce/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { OrderPreviewService } from './order-preview.service.js';

/** Seller side (session): creates the link. */
@Controller(API_BASE_PATH)
export class OrderPreviewController {
  constructor(@Inject(OrderPreviewService) private readonly preview: OrderPreviewService) {}

  @ApiRoute(routes.createOrderPreviewLink)
  create(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.createOrderPreviewLink>): Promise<OrderPreviewLink> {
    return this.preview.create(user, contract.body);
  }
}

/** Public (token alone, no cookie): the document to read and print. The token is never logged (the path is masked). */
@Controller(API_BASE_PATH)
export class PublicOrderPreviewController {
  constructor(@Inject(OrderPreviewService) private readonly preview: OrderPreviewService) {}

  @ApiRoute(routes.getPublicOrderPreview)
  async read(@Contract() contract: RequestContract<typeof routes.getPublicOrderPreview>, @Req() request: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const html = await this.preview.html(contract.params.token, request.ip);
    void reply
      .status(200)
      .header('content-type', 'text/html; charset=utf-8')
      .header('content-disposition', 'inline')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
      .header('x-robots-tag', 'noindex')
      .header('referrer-policy', 'no-referrer')
      .header('cache-control', 'no-store')
      .send(html);
  }
}
