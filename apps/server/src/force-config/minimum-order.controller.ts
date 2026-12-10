import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type MinimumOrderRuleRecord, type MinimumOrderSettings, type MyMinimumOrderResponse } from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { MinimumOrderService } from './minimum-order.service.js';

/** Minimum order. Thin: the central policy decided who may call; `mine` is scoped in the service. */
@Controller(API_BASE_PATH)
export class MinimumOrderController {
  constructor(@Inject(MinimumOrderService) private readonly service: MinimumOrderService) {}

  @ApiRoute(routes.getMyMinimumOrder)
  mine(@CurrentUserParam() user: CurrentUser): Promise<MyMinimumOrderResponse> {
    return this.service.mine(user);
  }

  @ApiRoute(routes.getMinimumOrderSettings)
  settings(): Promise<MinimumOrderSettings> {
    return this.service.settings();
  }

  @ApiRoute(routes.updateMinimumOrderAction)
  saveAction(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.updateMinimumOrderAction>): Promise<MinimumOrderSettings> {
    return this.service.saveAction(user, contract.body);
  }

  @ApiRoute(routes.createMinimumOrderRule)
  create(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.createMinimumOrderRule>): Promise<MinimumOrderRuleRecord> {
    return this.service.create(user, contract.body);
  }

  @ApiRoute(routes.updateMinimumOrderRule)
  update(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.updateMinimumOrderRule>): Promise<MinimumOrderRuleRecord> {
    return this.service.update(user, contract.params.id, contract.body);
  }

  @ApiRoute(routes.deleteMinimumOrderRule)
  async remove(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.deleteMinimumOrderRule>): Promise<void> {
    await this.service.remove(user, contract.params.id);
  }
}
