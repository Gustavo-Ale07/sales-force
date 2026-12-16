import { Controller, Headers, Inject, Res } from '@nestjs/common';
import { API_BASE_PATH, routes, type LearnContent, type LearnTracks, type LearnWatched } from '@salesforce/contracts';
import type { FastifyReply } from 'fastify';
import { AppError } from '../http/app-error.js';
import { LEARN_MEDIA_DIR } from '../platform/tokens.js';
import { learnFileSize, learnMediaPath, openLearnFile, parseRange, readLearnFile, srtToVtt, type LearnMediaKind } from './learn-media.js';
import { ApiRoute, Contract, type RequestContract } from '../http/route.js';
import { CurrentUserParam, type CurrentUser } from '../iam/current-user.js';
import { LearnService } from './learn.service.js';

@Controller(API_BASE_PATH)
export class LearnController {
  constructor(
    @Inject(LearnService) private readonly learn: LearnService,
    @Inject(LEARN_MEDIA_DIR) private readonly mediaDir: string | null,
  ) {}

  /** The video, whole or one interval of it: the player seeks and the app resumes an interrupted download with `Range`. */
  @ApiRoute(routes.getLearnVideo)
  async video(
    @CurrentUserParam() user: CurrentUser,
    @Contract() contract: RequestContract<typeof routes.getLearnVideo>,
    @Headers('range') rangeHeader: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { path, sha256, size } = await this.file(user, contract.params.id, 'video');
    const range = parseRange(rangeHeader, size);
    void reply.header('accept-ranges', 'bytes').header('etag', `"${sha256}"`);
    this.hardened(reply);
    if (range === 'unsatisfiable') {
      void reply.status(416).header('content-range', `bytes */${size}`).send();
      return;
    }
    const served = range ?? { start: 0, end: size - 1 };
    if (range !== null) void reply.status(206).header('content-range', `bytes ${served.start}-${served.end}/${size}`);
    void reply.header('content-type', 'video/mp4').header('content-length', served.end - served.start + 1).send(openLearnFile(path, served));
  }

  @ApiRoute(routes.getLearnThumbnail)
  async thumbnail(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.getLearnThumbnail>, @Res() reply: FastifyReply): Promise<void> {
    const { path } = await this.file(user, contract.params.id, 'thumbnail');
    this.hardened(reply);
    void reply.header('content-type', 'image/jpeg').send(await readLearnFile(path));
  }

  @ApiRoute(routes.getLearnCaptions)
  async captions(@CurrentUserParam() user: CurrentUser, @Contract() contract: RequestContract<typeof routes.getLearnCaptions>, @Res() reply: FastifyReply): Promise<void> {
    const { path } = await this.file(user, contract.params.id, 'captions');
    this.hardened(reply);
    void reply.header('content-type', 'text/vtt; charset=utf-8').send(srtToVtt((await readLearnFile(path)).toString('utf8')));
  }

  /** Authorization first (track by role), then the file of that lesson. Absent in any way = `not_found`. */
  private async file(user: CurrentUser, lessonId: string, kind: LearnMediaKind): Promise<{ path: string; sha256: string; size: number }> {
    const lesson = await this.learn.visibleLesson(user, lessonId);
    const sha256 = { video: lesson.videoSha256, thumbnail: lesson.thumbnailSha256, captions: lesson.captionsSha256 }[kind];
    if (sha256 === null || this.mediaDir === null) throw new AppError('not_found');
    const path = learnMediaPath(this.mediaDir, sha256, kind);
    const size = await learnFileSize(path);
    if (size === null || size === 0) throw new AppError('not_found');
    return { path, sha256, size };
  }

  private hardened(reply: FastifyReply): void {
    void reply
      .header('content-disposition', 'inline')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cross-origin-resource-policy', 'same-site')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-cache');
  }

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
