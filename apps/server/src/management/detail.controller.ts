import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type ManagementDetail } from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { DetailService } from './detail.service.js';

@Controller(API_BASE_PATH)
export class DetailController {
  constructor(@Inject(DetailService) private readonly service: DetailService) {}

  @ApiRoute(routes.getManagementDetail)
  detail(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementDetail>,
  ): Promise<ManagementDetail> {
    return this.service.detail(user, contract.query);
  }
}
