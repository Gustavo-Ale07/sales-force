import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type MailStatus, type OrderEmailRequestCreated, type OrderEmailRequestStatus } from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { MailRequestsService } from './mail-requests.service.js';

@Controller(API_BASE_PATH)
export class MailRequestsController {
  constructor(@Inject(MailRequestsService) private readonly mail: MailRequestsService) {}

  @ApiRoute(routes.getMailStatus)
  status(): Promise<MailStatus> {
    return this.mail.status();
  }

  @ApiRoute(routes.sendOrderEmail)
  send(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.sendOrderEmail>): Promise<OrderEmailRequestCreated> {
    return this.mail.create(user, contract.params.id, contract.body.to);
  }

  @ApiRoute(routes.getOrderEmailRequest)
  read(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.getOrderEmailRequest>): Promise<OrderEmailRequestStatus> {
    return this.mail.read(user, contract.params.requestId);
  }
}
