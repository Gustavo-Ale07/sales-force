import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type OwnerView, type OwnerViewAccess, type OwnerViewAccounts } from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { OwnerViewService } from './owner-view.service.js';

@Controller(API_BASE_PATH)
export class OwnerViewController {
  constructor(@Inject(OwnerViewService) private readonly service: OwnerViewService) {}

  @ApiRoute(routes.getOwnerViewAccess)
  access(@CurrentUserParam() user: CurrentUser): Promise<OwnerViewAccess> {
    return this.service.access(user);
  }

  @ApiRoute(routes.getOwnerView)
  view(@CurrentUserParam() user: CurrentUser): Promise<OwnerView> {
    return this.service.view(user);
  }

  @ApiRoute(routes.setOwnerDigest)
  digest(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.setOwnerDigest>): Promise<OwnerViewAccess> {
    return this.service.setDigest(user, contract.body.enabled);
  }

  @ApiRoute(routes.listOwnerViewAccounts)
  accounts(@CurrentUserParam() user: CurrentUser): Promise<OwnerViewAccounts> {
    return this.service.accounts(user);
  }

  @ApiRoute(routes.setOwnerViewAccess)
  setAccess(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.setOwnerViewAccess>): Promise<OwnerViewAccounts> {
    return this.service.setAccess(user, contract.params.accountId, contract.body.granted, contract.body.email, contract.body.extraEmails);
  }

  @ApiRoute(routes.setOwnerViewRecipients)
  setRecipients(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.setOwnerViewRecipients>): Promise<OwnerViewAccounts> {
    return this.service.setRecipients(user, contract.body.emails);
  }
}
