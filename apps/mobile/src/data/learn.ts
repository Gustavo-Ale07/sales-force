import type { LearnTracks } from "@salesforce/contracts";
import { callApi, type ApiClient } from "./api";

/** "Aprender": the server side of the training tracks (PAR-1 with the site's `lib/learn.ts`); the phone's copy is `learn-library.ts`. */
export interface LearnPort {
  /** Cut by role on the server; lessons without a video do not come. */
  tracks(): Promise<LearnTracks>;
  setWatched(lessonId: string, watched: boolean): Promise<void>;
}

export function createLearnPort(api: ApiClient): LearnPort {
  return {
    tracks: () => callApi(() => api.GET("/learn")),
    async setWatched(lessonId, watched) {
      await callApi(() => api.PUT("/learn/lessons/{id}/watched", { params: { path: { id: lessonId } }, body: { watched } }));
    },
  };
}

export const youtubeWatchUrl = (videoId: string): string => `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
