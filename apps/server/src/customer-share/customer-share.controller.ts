import { Controller, Headers, Inject, Req, Res } from '@nestjs/common';
import {
  API_BASE_PATH,
  routes,
  type CreateShareLinkResponse,
  type ShareLinkPage,
  type ShareLinksResponse,
  type ShareLinkView,
  type SubmitShareOrderResponse,
  type UsualItemsAvailability,
} from '@salesforce/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../http/app-error.js';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { CustomerShareService } from './customer-share.service.js';

/** Seller-side routes (session): generate, list and revoke the customer links. */
@Controller(API_BASE_PATH)
export class CustomerShareController {
  constructor(@Inject(CustomerShareService) private readonly share: CustomerShareService) {}

  @ApiRoute(routes.createCustomerShareLink)
  create(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.createCustomerShareLink>,
  ): Promise<CreateShareLinkResponse> {
    return this.share.create(user, contract.params.code);
  }

  @ApiRoute(routes.createCustomerUsualShareLink)
  createUsual(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.createCustomerUsualShareLink>,
  ): Promise<CreateShareLinkResponse> {
    return this.share.createUsual(user, contract.params.code);
  }

  @ApiRoute(routes.getCustomerUsualItems)
  usualItems(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getCustomerUsualItems>,
  ): Promise<UsualItemsAvailability> {
    return this.share.usualAvailability(user, contract.params.code);
  }

  @ApiRoute(routes.listCustomerShareLinks)
  list(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.listCustomerShareLinks>,
  ): Promise<ShareLinksResponse> {
    return this.share.list(user, contract.params.code);
  }

  @ApiRoute(routes.revokeShareLink)
  revoke(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.revokeShareLink>,
  ): Promise<ShareLinkView> {
    return this.share.revoke(user, contract.params.id);
  }
}

/**
 * The only public surface (`auth: 'public'`): authorised by the link token alone. No session, no cookie, no CurrentUser. The
 * token is a bearer secret: it is never logged (the request path is masked by the logger), echoed or audited.
 */
@Controller(API_BASE_PATH)
export class PublicShareController {
  constructor(@Inject(CustomerShareService) private readonly share: CustomerShareService) {}

  @ApiRoute(routes.getPublicShareLink)
  page(
    @Contract() contract: RequestContract<typeof routes.getPublicShareLink>,
    @Req() request: FastifyRequest,
  ): Promise<ShareLinkPage> {
    return this.share.page(contract.params.token, request.ip);
  }

  /** Binary route: the handler writes the reply itself; the same hardening headers as the seller image route. */
  @ApiRoute(routes.getPublicShareProductImage)
  async image(
    @Contract() contract: RequestContract<typeof routes.getPublicShareProductImage>,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const served = await this.share.image(contract.params.token, contract.params.code, request.ip, ifNoneMatch);
    if (served.kind === 'not_modified') {
      void reply.status(304).header('etag', served.etag).header('cache-control', 'no-store').send();
      return;
    }
    if (served.bytes.length === 0) throw new AppError('not_found');
    void reply
      .status(200)
      .header('content-type', served.contentType)
      .header('content-length', served.bytes.length)
      .header('content-disposition', 'inline')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cross-origin-resource-policy', 'same-origin')
      .header('etag', served.etag)
      .header('cache-control', 'no-store')
      .send(Buffer.from(served.bytes.buffer, served.bytes.byteOffset, served.bytes.byteLength));
  }

  @ApiRoute(routes.submitPublicShareOrder)
  submit(
    @Contract() contract: RequestContract<typeof routes.submitPublicShareOrder>,
    @Req() request: FastifyRequest,
  ): Promise<SubmitShareOrderResponse> {
    return this.share.submit(contract.params.token, contract.body, request.ip);
  }
}
