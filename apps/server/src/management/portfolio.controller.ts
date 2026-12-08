import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type MyPortfolio } from '@salesforce/contracts';
import { ApiRoute } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { PortfolioService } from './portfolio.service.js';

@Controller(API_BASE_PATH)
export class PortfolioController {
  constructor(@Inject(PortfolioService) private readonly portfolio: PortfolioService) {}

  @ApiRoute(routes.getMyPortfolio)
  mine(@CurrentUserParam() user: CurrentUser): Promise<MyPortfolio> {
    return this.portfolio.mine(user);
  }
}
