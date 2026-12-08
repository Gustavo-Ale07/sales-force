import { Controller, Inject, Res } from '@nestjs/common';
import { API_BASE_PATH, EXPORT_CONTENT_TYPES, routes, type ManagementCommission } from '@salesforce/contracts';
import type { FastifyReply } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { CommissionService } from './commission.service.js';

@Controller(API_BASE_PATH)
export class CommissionController {
  constructor(@Inject(CommissionService) private readonly service: CommissionService) {}

  @ApiRoute(routes.getManagementCommission)
  commission(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementCommission>,
  ): Promise<ManagementCommission> {
    return this.service.commission(user, contract.query);
  }

  @ApiRoute(routes.exportManagementCommission)
  async export(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.exportManagementCommission>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.service.file(user, contract.query);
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
