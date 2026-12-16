import type { LearnTracks } from "@salesforce/contracts";
import { callApi, type ApiClient } from "./api";

/** "Aprender": training tracks of YouTube lessons; online only (PAR-1 with the site's `lib/learn.ts`). */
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
