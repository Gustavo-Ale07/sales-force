import { Controller, Inject } from '@nestjs/common';
import {
  API_BASE_PATH,
  routes,
  type CustomerPriceVersion,
  type PriceExceptionPricesResponse,
  type PriceExceptionsResponse,
} from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { CustomerPriceVersionService } from './customer-price-version.service.js';

/** PRICEVER-1. Thin: the role gate is the route policy, the rules are the service and the domain. */
@Controller(API_BASE_PATH)
export class CustomerPriceVersionController {
  constructor(@Inject(CustomerPriceVersionService) private readonly service: CustomerPriceVersionService) {}

  @ApiRoute(routes.getCustomerPriceVersion)
  get(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getCustomerPriceVersion>,
  ): Promise<CustomerPriceVersion> {
    return this.service.get(user, contract.params.code);
  }

  @ApiRoute(routes.updateCustomerPriceVersion)
  update(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.updateCustomerPriceVersion>,
  ): Promise<CustomerPriceVersion> {
    return this.service.update(user, contract.params.code, contract.body);
  }

  @ApiRoute(routes.listPriceExceptions)
  exceptions(@CurrentUserParam() user: CurrentUser): Promise<PriceExceptionsResponse> {
    return this.service.listExceptions(user);
  }

  @ApiRoute(routes.getPriceExceptionPrices)
  exceptionPrices(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getPriceExceptionPrices>,
  ): Promise<PriceExceptionPricesResponse> {
    return this.service.exceptionPrices(user, contract.params.versionId, contract.query);
  }
}
