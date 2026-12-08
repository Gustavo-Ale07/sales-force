import { Controller, Inject, Res } from '@nestjs/common';
import { API_BASE_PATH, EXPORT_CONTENT_TYPES, routes, type ManagementRegions } from '@salesforce/contracts';
import type { FastifyReply } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { RegionsService } from './regions.service.js';

@Controller(API_BASE_PATH)
export class RegionsController {
  constructor(@Inject(RegionsService) private readonly service: RegionsService) {}

  @ApiRoute(routes.getManagementRegions)
  regions(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementRegions>,
  ): Promise<ManagementRegions> {
    return this.service.regions(user, contract.query);
  }

  @ApiRoute(routes.exportManagementRegions)
  async export(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.exportManagementRegions>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.service.file(user, contract.query);
    void reply
      .status(200)
      .header('content-type', EXPORT_CONTENT_TYPES.xlsx)
      .header('content-disposition', `attachment; filename="${file.fileName}"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .send(file.body);
  }
}
