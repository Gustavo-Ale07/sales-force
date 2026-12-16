import { Controller, Inject } from '@nestjs/common';
import { API_BASE_PATH, routes, type LearnContent, type LearnTracks, type LearnWatched } from '@salesforce/contracts';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { LearnService } from './learn.service.js';

@Controller(API_BASE_PATH)
export class LearnController {
  constructor(@Inject(LearnService) private readonly learn: LearnService) {}

  @ApiRoute(routes.getLearnTracks)
  tracks(@CurrentUserParam() user: CurrentUser): Promise<LearnTracks> {
    return this.learn.tracks(user);
  }

  @ApiRoute(routes.setLearnLessonWatched)
  watched(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.setLearnLessonWatched>): Promise<LearnWatched> {
    return this.learn.setWatched(user, contract.params.id, contract.body.watched);
  }

  @ApiRoute(routes.getLearnContent)
  content(): Promise<LearnContent> {
    return this.learn.content();
  }

  @ApiRoute(routes.createLearnModule)
  createModule(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.createLearnModule>): Promise<LearnContent> {
    return this.learn.createModule(user, contract.body);
  }

  @ApiRoute(routes.updateLearnModule)
  updateModule(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.updateLearnModule>): Promise<LearnContent> {
    return this.learn.updateModule(user, contract.params.id, contract.body);
  }

  @ApiRoute(routes.deleteLearnModule)
  deleteModule(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.deleteLearnModule>): Promise<LearnContent> {
    return this.learn.deleteModule(user, contract.params.id);
  }

  @ApiRoute(routes.moveLearnModule)
  moveModule(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.moveLearnModule>): Promise<LearnContent> {
    return this.learn.moveModule(user, contract.params.id, contract.body.direction);
  }

  @ApiRoute(routes.createLearnLesson)
  createLesson(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.createLearnLesson>): Promise<LearnContent> {
    return this.learn.createLesson(user, contract.params.id, contract.body);
  }

  @ApiRoute(routes.updateLearnLesson)
  updateLesson(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.updateLearnLesson>): Promise<LearnContent> {
    return this.learn.updateLesson(user, contract.params.id, contract.body);
  }

  @ApiRoute(routes.deleteLearnLesson)
  deleteLesson(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.deleteLearnLesson>): Promise<LearnContent> {
    return this.learn.deleteLesson(user, contract.params.id);
  }

  @ApiRoute(routes.moveLearnLesson)
  moveLesson(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.moveLearnLesson>): Promise<LearnContent> {
    return this.learn.moveLesson(user, contract.params.id, contract.body.direction);
  }

  @ApiRoute(routes.importLearnContent)
  importContent(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.importLearnContent>): Promise<LearnContent> {
    return this.learn.importContent(user, contract.body);
  }
}
