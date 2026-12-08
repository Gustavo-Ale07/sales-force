import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type CommissionSimulation, type ManagementOrderCommission } from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { ForecastService } from './forecast.service.js';

@Controller(API_BASE_PATH)
export class ForecastController {
  constructor(@Inject(ForecastService) private readonly service: ForecastService) {}

  @ApiRoute(routes.getManagementOrderCommission)
  order(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getManagementOrderCommission>,
  ): Promise<ManagementOrderCommission> {
    return this.service.order(user, contract.params.id);
  }

  /** POST for the size of the input only: it reads and computes, writes nothing. */
  @ApiRoute(routes.simulateManagementCommission)
  simulate(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.simulateManagementCommission>,
  ): Promise<CommissionSimulation> {
    return this.service.simulate(user, contract.body);
  }
}
