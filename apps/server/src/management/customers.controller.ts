import { Controller, Inject, Res } from '@nestjs/common';
import { API_BASE_PATH, EXPORT_CONTENT_TYPES, routes, type ManagementCustomers } from '@salesforce/contracts';
import type { FastifyReply } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { CustomersService } from './customers.service.js';

@Controller(API_BASE_PATH)
export class CustomersController {
  constructor(@Inject(CustomersService) private readonly customers: CustomersService) {}

  @ApiRoute(routes.getManagementCustomers)
  get(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementCustomers>,
  ): Promise<ManagementCustomers> {
    return this.customers.get(user, contract.query);
  }

  @ApiRoute(routes.exportManagementCustomers)
  async export(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.exportManagementCustomers>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const file = await this.customers.file(user, contract.query);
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
