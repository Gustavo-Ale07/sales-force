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
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check('learn_lesson_video_chk', sql`${t.videoId} ~ '^[A-Za-z0-9_-]{11}$'`),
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
