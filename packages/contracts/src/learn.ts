import { z } from 'zod';
import { named } from './primitives.js';

/**
 * "Aprender" (owner 2026-12-16): training tracks made of modules and lessons; each lesson has a video
 * stored on the Force server (owner 2026-12-16). A YouTube video id may still exist on a lesson that has no server video yet:
 * the Force keeps only the id, never an address to put in a frame.
 */
export const LearnTrackSchema = z.enum(['seller', 'manager']);
export type LearnTrack = z.infer<typeof LearnTrackSchema>;

export const LearnVideoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);

const title = z.string().trim().min(1).max(120);
const summary = z.string().trim().max(300);
const durationMinutes = z.number().int().min(1).max(600).nullable();

/** The server video of a lesson. Every `*Version` is the content hash of the file: it changes when the file does. */
export const LearnVideoSchema = named(
  'LearnVideo',
  z.object({ version: z.string(), bytes: z.number().int(), thumbnailVersion: z.string().nullable(), captionsVersion: z.string().nullable() }),
);
export type LearnVideo = z.infer<typeof LearnVideoSchema>;

export const LearnLessonSchema = named(
  'LearnLesson',
  z.object({
    id: z.uuid(),
    title: z.string(),
    summary: z.string(),
    durationMinutes: z.number().int().nullable(),
    videoId: LearnVideoIdSchema.nullable(),
    video: LearnVideoSchema.nullable(),
    watched: z.boolean(),
  }),
);
export type LearnLesson = z.infer<typeof LearnLessonSchema>;

export const LearnModuleSchema = named('LearnModule', z.object({ id: z.uuid(), title: z.string(), lessons: z.array(LearnLessonSchema) }));
export type LearnModule = z.infer<typeof LearnModuleSchema>;

export const LearnTracksSchema = named(
  'LearnTracks',
  z.object({
    /** Only what this account may see: lessons with a video, in order; an empty module or track is left out. */
    tracks: z.array(z.object({ track: LearnTrackSchema, modules: z.array(LearnModuleSchema) })),
  }),
);
export type LearnTracks = z.infer<typeof LearnTracksSchema>;

export const LearnWatchedSchema = named('LearnWatched', z.object({ watched: z.boolean() }));
export type LearnWatched = z.infer<typeof LearnWatchedSchema>;
export const SetLearnWatchedSchema = named('SetLearnWatched', z.object({ watched: z.boolean() }));

export const LearnContentSchema = named(
  'LearnContent',
  z.object({
    /** Everything, for whoever edits: lessons without a video included. In order. */
    modules: z.array(
      z.object({
        id: z.uuid(),
        track: LearnTrackSchema,
        title: z.string(),
        lessons: z.array(
          z.object({
            id: z.uuid(),
            title: z.string(),
            summary: z.string(),
            durationMinutes: z.number().int().nullable(),
            videoId: LearnVideoIdSchema.nullable(),
            /** The video is on the Force server (put there by the operator tool). */
            hasVideo: z.boolean(),
          }),
        ),
      }),
    ),
  }),
);
export type LearnContent = z.infer<typeof LearnContentSchema>;

export const CreateLearnModuleSchema = named('CreateLearnModule', z.object({ track: LearnTrackSchema, title }));
export type CreateLearnModule = z.infer<typeof CreateLearnModuleSchema>;

export const UpdateLearnModuleSchema = named('UpdateLearnModule', z.object({ track: LearnTrackSchema.optional(), title: title.optional() }));
export type UpdateLearnModule = z.infer<typeof UpdateLearnModuleSchema>;

/** `youtubeUrl`: a YouTube address; `null` or empty removes the video (the lesson then disappears for viewers). */
const youtubeUrl = z.string().trim().max(200).nullable();

export const CreateLearnLessonSchema = named(
  'CreateLearnLesson',
  z.object({ title, summary: summary.optional(), durationMinutes: durationMinutes.optional(), youtubeUrl: youtubeUrl.optional() }),
);
export type CreateLearnLesson = z.infer<typeof CreateLearnLessonSchema>;

export const UpdateLearnLessonSchema = named(
  'UpdateLearnLesson',
  z.object({ title: title.optional(), summary: summary.optional(), durationMinutes: durationMinutes.optional(), youtubeUrl: youtubeUrl.optional() }),
);
export type UpdateLearnLesson = z.infer<typeof UpdateLearnLessonSchema>;

export const MoveLearnItemSchema = named('MoveLearnItem', z.object({ direction: z.enum(['up', 'down']) }));
export type MoveLearnItem = z.infer<typeof MoveLearnItemSchema>;

/** Structure without videos. A module already there (same track and title) is left as it is. */
export const ImportLearnContentSchema = named(
  'ImportLearnContent',
  z.object({
    modules: z
      .array(
        z.object({
          track: LearnTrackSchema,
          title,
          lessons: z.array(z.object({ title, summary: summary.optional(), durationMinutes: durationMinutes.optional() })).max(60),
        }),
      )
      .min(1)
      .max(60),
  }),
);
export type ImportLearnContent = z.infer<typeof ImportLearnContentSchema>;

export const LearnIdPathSchema = z.object({ id: z.uuid() });
