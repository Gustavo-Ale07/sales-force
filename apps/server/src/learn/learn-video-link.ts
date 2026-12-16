import { createHash } from 'node:crypto';
import { LearnTrackSchema } from '@salesforce/contracts';
import { learnLesson, learnModule, type Database } from '@salesforce/db';
import { eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import { AUDIT_ACTIONS, type AuditService } from '../iam/audit.service.js';
import { learnMediaPath, readLearnFile, type LearnMediaKind } from './learn-media.js';

/**
 * Operator step that ties files already in LEARN_MEDIA_DIR to lessons already registered in Parâmetros > Aprender. It never creates,
 * renames or reorders anything: a lesson is found by track, module title and lesson title, and only its video fields change. In the
 * same update its YouTube link is removed, so a lesson is never left without a video.
 */
const sha = z.string().regex(/^[0-9a-f]{64}$/);
export const LearnManifestSchema = z.object({
  lessons: z.array(z.object({ track: LearnTrackSchema, module: z.string(), lesson: z.string(), video: sha, thumbnail: sha.nullable(), captions: sha.nullable() })).min(1),
});
export type LearnManifest = z.infer<typeof LearnManifestSchema>;

export interface LearnLinkReport {
  readonly linked: number;
  readonly unchanged: number;
  /** "module / lesson" of each entry that was left out, with why. */
  readonly skipped: readonly string[];
  /** After the run. */
  readonly withServerVideo: number;
  readonly withYoutube: number;
  readonly withoutVideo: number;
}

/** Titles as typed by a person: accents, case, dashes and spacing do not tell two lessons apart. */
export const titleKey = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

async function checkFile(dir: string, hash: string, kind: LearnMediaKind): Promise<number | null> {
  try {
    const bytes = await readLearnFile(learnMediaPath(dir, hash, kind));
    return createHash('sha256').update(bytes).digest('hex') === hash ? bytes.length : null;
  } catch {
    return null;
  }
}

export async function linkLearnVideos(db: Database, audit: AuditService, dir: string, manifest: LearnManifest): Promise<LearnLinkReport> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ track: learnModule.track, module: learnModule.title, lesson: learnLesson })
      .from(learnLesson)
      .innerJoin(learnModule, eq(learnModule.id, learnLesson.moduleId));
    const skipped: string[] = [];
    let linked = 0;
    let unchanged = 0;
    for (const entry of manifest.lessons) {
      const name = `${entry.module} / ${entry.lesson}`;
      const found = rows.filter((row) => row.track === entry.track && titleKey(row.module) === titleKey(entry.module) && titleKey(row.lesson.title) === titleKey(entry.lesson));
      const [only, ...others] = found;
      if (only === undefined || others.length > 0) {
        skipped.push(`${name}: ${only === undefined ? 'aula não cadastrada' : 'mais de uma aula com este título'}`);
        continue;
      }
      const videoBytes = await checkFile(dir, entry.video, 'video');
      const thumbnail = entry.thumbnail === null || (await checkFile(dir, entry.thumbnail, 'thumbnail')) !== null;
      const captions = entry.captions === null || (await checkFile(dir, entry.captions, 'captions')) !== null;
      if (videoBytes === null || !thumbnail || !captions) {
        skipped.push(`${name}: arquivo ausente ou diferente do manifesto`);
        continue;
      }
      const current = only.lesson;
      if (current.videoId === null && current.videoSha256 === entry.video && current.thumbnailSha256 === entry.thumbnail && current.captionsSha256 === entry.captions) {
        unchanged += 1;
        continue;
      }
      await tx
        .update(learnLesson)
        .set({ videoSha256: entry.video, videoBytes, thumbnailSha256: entry.thumbnail, captionsSha256: entry.captions, videoId: null })
        .where(eq(learnLesson.id, current.id));
      await audit.record({ action: AUDIT_ACTIONS.learnContentChanged, actorAccountId: null, detail: { entity: 'lesson', operation: 'link_video', id: current.id } }, tx);
      linked += 1;
    }
    const all = await tx.select({ videoId: learnLesson.videoId, video: learnLesson.videoSha256 }).from(learnLesson);
    const youtube = await tx.select({ id: learnLesson.id }).from(learnLesson).where(isNotNull(learnLesson.videoId));
    return {
      linked,
      unchanged,
      skipped,
      withServerVideo: all.filter((row) => row.video !== null).length,
      withYoutube: youtube.length,
      withoutVideo: all.filter((row) => row.video === null && row.videoId === null).length,
    };
  });
}
