import { Controller, Inject, Res } from '@nestjs/common';
import { API_BASE_PATH, EXPORT_CONTENT_TYPES, routes, type ManagementMonth, type ManagementSellerDetail } from '@salesforce/contracts';
import type { FastifyReply } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { ManagementService } from './management.service.js';

@Controller(API_BASE_PATH)
export class ManagementController {
  constructor(@Inject(ManagementService) private readonly management: ManagementService) {}

  @ApiRoute(routes.getManagementMonth)
  month(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementMonth>,
  ): Promise<ManagementMonth> {
    return this.management.month(user, contract.query);
  }

  @ApiRoute(routes.getManagementSeller)
  seller(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementSeller>,
  ): Promise<ManagementSellerDetail> {
    return this.management.seller(user, contract.params.sellerCode, contract.query.month);
  }

  @ApiRoute(routes.exportManagementMonth)
  async export(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.exportManagementMonth>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.management.file(user, contract.query);
    void reply
      .status(200)
      .header('content-type', EXPORT_CONTENT_TYPES.xlsx)
      .header('content-disposition', `attachment; filename="${file.fileName}"`)
      // Commercial data behind a cookie: never stored by a cache.
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .send(file.body);
  }
}
