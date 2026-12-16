import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { account } from './iam.js';

/**
 * "Aprender" (owner 2026-12-16): training modules and lessons, edited by the management profiles. A lesson keeps only the YouTube
 * video id (11 characters), never an address; without one it is not shown to anyone.
 */
export const learnModule = pgTable(
  'learn_module',
  {
    id: uuid('id').primaryKey(),
    track: text('track').notNull(),
    title: text('title').notNull(),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [check('learn_module_track_chk', sql`${t.track} in ('seller', 'manager')`)],
);

export const learnLesson = pgTable(
  'learn_lesson',
  {
    id: uuid('id').primaryKey(),
    moduleId: uuid('module_id')
      .notNull()
      .references(() => learnModule.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    durationMinutes: integer('duration_minutes'),
    videoId: text('video_id'),
    // Server video: the files are `<sha256>.mp4|jpg|srt` in LEARN_MEDIA_DIR, outside the database, the repository and the image.
    videoSha256: text('video_sha256'),
    videoBytes: integer('video_bytes'),
    thumbnailSha256: text('thumbnail_sha256'),
    captionsSha256: text('captions_sha256'),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check('learn_lesson_video_chk', sql`${t.videoId} ~ '^[A-Za-z0-9_-]{11}$'`),
    check('learn_lesson_video_file_chk', sql`${t.videoSha256} ~ '^[0-9a-f]{64}$' and ${t.videoBytes} > 0`),
    check('learn_lesson_video_pair_chk', sql`(${t.videoSha256} is null) = (${t.videoBytes} is null)`),
    check('learn_lesson_thumbnail_chk', sql`${t.thumbnailSha256} ~ '^[0-9a-f]{64}$'`),
    check('learn_lesson_captions_chk', sql`${t.captionsSha256} ~ '^[0-9a-f]{64}$'`),
    // Serves: the lessons of a module, and the cascade from a deleted module.
    index('learn_lesson_module_idx').on(t.moduleId),
  ],
);

/** "Assistida", per account. */
export const learnWatched = pgTable(
  'learn_watched',
  {
    accountId: uuid('account_id')
      .notNull()
      .references(() => account.id, { onDelete: 'cascade' }),
    lessonId: uuid('lesson_id')
      .notNull()
      .references(() => learnLesson.id, { onDelete: 'cascade' }),
    watchedAt: timestamp('watched_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.lessonId] }), index('learn_watched_lesson_idx').on(t.lessonId)],
);
