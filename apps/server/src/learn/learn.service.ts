import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateLearnLesson,
  CreateLearnModule,
  ImportLearnContent,
  LearnContent,
  LearnTrack,
  LearnTracks,
  LearnWatched,
  UpdateLearnLesson,
  UpdateLearnModule,
} from '@salesforce/contracts';
import { learnLesson, learnModule, learnWatched, type Database } from '@salesforce/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import { AppError } from '../http/app-error.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { uuidv7 } from '../platform/ids.js';
import { CLOCK, DATABASE, type Clock } from '../platform/tokens.js';
import { youtubeVideoId } from './youtube.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Direction = 'up' | 'down';

/** The manager track is for the manager profile only (owner 2026-12-16). */
function visibleTracks(user: CurrentUser): readonly LearnTrack[] {
  return user.role === 'manager' ? ['seller', 'manager'] : ['seller'];
}

/** `null`/empty = no video; anything that is not a YouTube address is refused. */
function videoOf(url: string | null | undefined): string | null {
  if (url === null || url === undefined || url === '') return null;
  const id = youtubeVideoId(url);
  if (id === null) {
    throw new AppError('validation_failed', {
      message: 'Informe um link de vídeo do YouTube.',
      details: { issues: [{ path: 'youtubeUrl', code: 'invalid_youtube_url' }] },
    });
  }
  return id;
}

/** The ids in their new order: the one moved trades places with its neighbour (at an end, nothing changes). */
function moved(ids: readonly string[], id: string, direction: Direction): string[] {
  const next = [...ids];
  const from = next.indexOf(id);
  const to = direction === 'up' ? from - 1 : from + 1;
  const [a, b] = [next[from], next[to]];
  if (a !== undefined && b !== undefined) {
    next[from] = b;
    next[to] = a;
  }
  return next;
}

/**
 * "Aprender": the training content and each account's watched marks. Reading is for every profile (the service decides which track);
 * editing is restricted by the route policy. Content changes are audited.
 */
@Injectable()
export class LearnService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async tracks(user: CurrentUser): Promise<LearnTracks> {
    const modules = await this.modules();
    const marks = await this.db.select({ lessonId: learnWatched.lessonId }).from(learnWatched).where(eq(learnWatched.accountId, user.accountId));
    const watched = new Set(marks.map((mark) => mark.lessonId));
    const tracks = visibleTracks(user).map((track) => ({
      track,
      modules: modules
        .filter((module) => module.track === track)
        .map((module) => ({
          id: module.id,
          title: module.title,
          lessons: module.lessons.flatMap(({ hasVideo, video, ...lesson }) =>
            lesson.videoId === null && !hasVideo ? [] : [{ ...lesson, video, watched: watched.has(lesson.id) }],
          ),
        }))
        .filter((module) => module.lessons.length > 0),
    }));
    return { tracks: tracks.filter((track) => track.modules.length > 0) };
  }

  /** A lesson this account may open: it exists, has a video and is of a visible track. Anything else is the same `not_found`. */
  async visibleLesson(user: CurrentUser, lessonId: string): Promise<typeof learnLesson.$inferSelect> {
    const [row] = await this.db
      .select({ track: learnModule.track, lesson: learnLesson })
      .from(learnLesson)
      .innerJoin(learnModule, eq(learnModule.id, learnLesson.moduleId))
      .where(eq(learnLesson.id, lessonId));
    if (row === undefined || (row.lesson.videoId === null && row.lesson.videoSha256 === null) || !visibleTracks(user).includes(row.track as LearnTrack)) {
      throw new AppError('not_found');
    }
    return row.lesson;
  }

  async setWatched(user: CurrentUser, lessonId: string, watched: boolean): Promise<LearnWatched> {
    await this.visibleLesson(user, lessonId);
    if (watched) {
      await this.db.insert(learnWatched).values({ accountId: user.accountId, lessonId, watchedAt: this.clock() }).onConflictDoNothing();
    } else {
      await this.db.delete(learnWatched).where(and(eq(learnWatched.accountId, user.accountId), eq(learnWatched.lessonId, lessonId)));
    }
    return { watched };
  }

  /** Everything, in order (the editor; lessons without a video included). */
  async content(): Promise<LearnContent> {
    const modules = await this.modules();
    return { modules: modules.map((module) => ({ ...module, lessons: module.lessons.map(({ video: _video, ...lesson }) => lesson) })) };
  }

  private async modules() {
    const modules = await this.db.select().from(learnModule).orderBy(asc(learnModule.track), asc(learnModule.position), asc(learnModule.createdAt));
    const lessons = await this.db.select().from(learnLesson).orderBy(asc(learnLesson.position), asc(learnLesson.createdAt));
    return modules.map((module) => ({
        id: module.id,
        track: module.track as LearnTrack,
        title: module.title,
        lessons: lessons
          .filter((lesson) => lesson.moduleId === module.id)
          .map((lesson) => ({
            id: lesson.id,
            title: lesson.title,
            summary: lesson.summary,
            durationMinutes: lesson.durationMinutes,
            videoId: lesson.videoId,
            hasVideo: lesson.videoSha256 !== null,
            video:
              lesson.videoSha256 === null || lesson.videoBytes === null
                ? null
                : { version: lesson.videoSha256, bytes: lesson.videoBytes, thumbnailVersion: lesson.thumbnailSha256, captionsVersion: lesson.captionsSha256 },
          })),
    }));
  }

  createModule(user: CurrentUser, input: CreateLearnModule): Promise<LearnContent> {
    return this.change(user, 'module', 'create', async (tx) => {
      const id = uuidv7(this.clock().getTime());
      await tx.insert(learnModule).values({ id, track: input.track, title: input.title, position: await this.nextModulePosition(tx, input.track), createdAt: this.clock() });
      return id;
    });
  }

  updateModule(user: CurrentUser, id: string, input: UpdateLearnModule): Promise<LearnContent> {
    return this.change(user, 'module', 'update', async (tx) => {
      const current = await this.moduleRow(tx, id);
      const changesTrack = input.track !== undefined && input.track !== current.track;
      await tx
        .update(learnModule)
        .set({
          title: input.title ?? current.title,
          ...(changesTrack && input.track !== undefined ? { track: input.track, position: await this.nextModulePosition(tx, input.track) } : {}),
        })
        .where(eq(learnModule.id, id));
      return id;
    });
  }

  deleteModule(user: CurrentUser, id: string): Promise<LearnContent> {
    return this.change(user, 'module', 'delete', async (tx) => {
      await this.moduleRow(tx, id);
      await tx.delete(learnModule).where(eq(learnModule.id, id));
      return id;
    });
  }

  moveModule(user: CurrentUser, id: string, direction: Direction): Promise<LearnContent> {
    return this.change(user, 'module', 'move', async (tx) => {
      const current = await this.moduleRow(tx, id);
      const siblings = await tx
        .select({ id: learnModule.id })
        .from(learnModule)
        .where(eq(learnModule.track, current.track))
        .orderBy(asc(learnModule.position), asc(learnModule.createdAt));
      for (const [position, sibling] of moved(siblings.map((row) => row.id), id, direction).entries()) {
        await tx.update(learnModule).set({ position }).where(eq(learnModule.id, sibling));
      }
      return id;
    });
  }

  createLesson(user: CurrentUser, moduleId: string, input: CreateLearnLesson): Promise<LearnContent> {
    const videoId = videoOf(input.youtubeUrl);
    return this.change(user, 'lesson', 'create', async (tx) => {
      await this.moduleRow(tx, moduleId);
      return this.insertLesson(tx, moduleId, { ...input, videoId });
    });
  }

  updateLesson(user: CurrentUser, id: string, input: UpdateLearnLesson): Promise<LearnContent> {
    // Absent = keep; null or empty = remove.
    const video = input.youtubeUrl === undefined ? {} : { videoId: videoOf(input.youtubeUrl) };
    return this.change(user, 'lesson', 'update', async (tx) => {
      const current = await this.lessonRow(tx, id);
      await tx
        .update(learnLesson)
        .set({
          title: input.title ?? current.title,
          summary: input.summary ?? current.summary,
          durationMinutes: input.durationMinutes === undefined ? current.durationMinutes : input.durationMinutes,
          ...video,
        })
        .where(eq(learnLesson.id, id));
      return id;
    });
  }

  deleteLesson(user: CurrentUser, id: string): Promise<LearnContent> {
    return this.change(user, 'lesson', 'delete', async (tx) => {
      await this.lessonRow(tx, id);
      await tx.delete(learnLesson).where(eq(learnLesson.id, id));
      return id;
    });
  }

  moveLesson(user: CurrentUser, id: string, direction: Direction): Promise<LearnContent> {
    return this.change(user, 'lesson', 'move', async (tx) => {
      const current = await this.lessonRow(tx, id);
      const siblings = await tx
        .select({ id: learnLesson.id })
        .from(learnLesson)
        .where(eq(learnLesson.moduleId, current.moduleId))
        .orderBy(asc(learnLesson.position), asc(learnLesson.createdAt));
      for (const [position, sibling] of moved(siblings.map((row) => row.id), id, direction).entries()) {
        await tx.update(learnLesson).set({ position }).where(eq(learnLesson.id, sibling));
      }
      return id;
    });
  }

  /** Structure without videos; a module already there (same track and title) is not touched, so importing twice adds nothing. */
  importContent(user: CurrentUser, input: ImportLearnContent): Promise<LearnContent> {
    return this.change(user, 'content', 'import', async (tx) => {
      for (const module of input.modules) {
        const [existing] = await tx
          .select({ id: learnModule.id })
          .from(learnModule)
          .where(and(eq(learnModule.track, module.track), eq(learnModule.title, module.title)))
          .limit(1);
        if (existing !== undefined) continue;
        const id = uuidv7(this.clock().getTime());
        await tx.insert(learnModule).values({ id, track: module.track, title: module.title, position: await this.nextModulePosition(tx, module.track), createdAt: this.clock() });
        for (const lesson of module.lessons) await this.insertLesson(tx, id, { ...lesson, videoId: null });
      }
      return null;
    });
  }

  private async insertLesson(
    tx: Tx,
    moduleId: string,
    lesson: { title: string; summary?: string | undefined; durationMinutes?: number | null | undefined; videoId: string | null },
  ): Promise<string> {
    const id = uuidv7(this.clock().getTime());
    const [row] = await tx
      .select({ next: sql<number>`coalesce(max(${learnLesson.position}) + 1, 0)`.mapWith(Number) })
      .from(learnLesson)
      .where(eq(learnLesson.moduleId, moduleId));
    await tx.insert(learnLesson).values({
      id,
      moduleId,
      title: lesson.title,
      summary: lesson.summary ?? '',
      durationMinutes: lesson.durationMinutes ?? null,
      videoId: lesson.videoId,
      position: row?.next ?? 0,
      createdAt: this.clock(),
    });
    return id;
  }

  private async nextModulePosition(tx: Tx, track: string): Promise<number> {
    const [row] = await tx
      .select({ next: sql<number>`coalesce(max(${learnModule.position}) + 1, 0)`.mapWith(Number) })
      .from(learnModule)
      .where(eq(learnModule.track, track));
    return row?.next ?? 0;
  }

  private async moduleRow(tx: Tx, id: string): Promise<typeof learnModule.$inferSelect> {
    const [row] = await tx.select().from(learnModule).where(eq(learnModule.id, id));
    if (row === undefined) throw new AppError('not_found');
    return row;
  }

  private async lessonRow(tx: Tx, id: string): Promise<typeof learnLesson.$inferSelect> {
    const [row] = await tx.select().from(learnLesson).where(eq(learnLesson.id, id));
    if (row === undefined) throw new AppError('not_found');
    return row;
  }

  /** One content change and its audit record in the same transaction; answers the new content. */
  private async change(user: CurrentUser, entity: string, operation: string, apply: (tx: Tx) => Promise<string | null>): Promise<LearnContent> {
    await this.db.transaction(async (tx) => {
      const id = await apply(tx);
      await this.audit.record({ action: AUDIT_ACTIONS.learnContentChanged, actorAccountId: user.accountId, detail: { entity, operation, id } }, tx);
    });
    return this.content();
  }
}
