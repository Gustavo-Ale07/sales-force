import { Controller, Inject, Res } from '@nestjs/common';
import { API_BASE_PATH, EXPORT_CONTENT_TYPES, routes, type ManagementProducts } from '@salesforce/contracts';
import type { FastifyReply } from 'fastify';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { ProductsService } from './products.service.js';

@Controller(API_BASE_PATH)
export class ProductsController {
  constructor(@Inject(ProductsService) private readonly service: ProductsService) {}

  @ApiRoute(routes.getManagementProducts)
  products(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementProducts>,
  ): Promise<ManagementProducts> {
    return this.service.products(user, contract.query);
  }

  @ApiRoute(routes.exportManagementProducts)
  async export(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.exportManagementProducts>,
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
