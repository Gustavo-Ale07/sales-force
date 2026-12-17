import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type DaysOff, type ManagementOutlook, type ManagementOverdue, type ManagementRegionEvolution } from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { InsightService } from './insight.service.js';

@Controller(API_BASE_PATH)
export class InsightController {
  constructor(@Inject(InsightService) private readonly service: InsightService) {}

  @ApiRoute(routes.getManagementOutlook)
  outlook(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.getManagementOutlook>): Promise<ManagementOutlook> {
    return this.service.outlook(user, contract.query);
  }

  @ApiRoute(routes.getManagementOverdue)
  overdue(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.getManagementOverdue>): Promise<ManagementOverdue> {
    return this.service.overdue(user, contract.query);
  }

  @ApiRoute(routes.getManagementRegionEvolution)
  evolution(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.getManagementRegionEvolution>): Promise<ManagementRegionEvolution> {
    return this.service.regionEvolution(user, contract.query);
  }

  @ApiRoute(routes.getDaysOff)
  daysOff(@CurrentUserParam() user: CurrentUser): Promise<DaysOff> {
    return this.service.daysOff(user);
  }

  @ApiRoute(routes.setDayOff)
  setDayOff(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.setDayOff>): Promise<DaysOff> {
    return this.service.setDayOff(user, contract.params.day, contract.body);
  }
}
