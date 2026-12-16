import type { ApiSchema } from "@salesforce/contracts/client";
import { queryOptions } from "@tanstack/react-query";
import { callApi, type ApiClient } from "./api";

/** "Aprender": training tracks of video lessons. The server cuts the tracks by role and hides lessons without a video. */

export const learnKeys = { tracks: ["learn", "tracks"] as const, content: ["learn", "content"] as const };

export type LearnMediaKind = "video" | "thumbnail" | "captions";

const MEDIA_PATHS = {
  video: "/learn/lessons/{id}/video",
  thumbnail: "/learn/lessons/{id}/thumbnail",
  captions: "/learn/lessons/{id}/captions",
} as const;

/** A lesson file, fetched by the client (a <video>/<img> address cannot send X-Server-Code). `version` is the content hash. */
export const learnMediaQueryOptions = (api: ApiClient, lessonId: string, kind: LearnMediaKind, version: string | null) =>
  queryOptions({
    queryKey: ["learn", "media", lessonId, kind, version] as const,
    queryFn: async () => (await callApi(() => api.GET(MEDIA_PATHS[kind], { params: { path: { id: lessonId } }, parseAs: "blob" }))) as unknown as Blob,
    enabled: version !== null,
    staleTime: Infinity,
  });

export const learnTracksQueryOptions = (api: ApiClient) => queryOptions({ queryKey: learnKeys.tracks, queryFn: () => callApi(() => api.GET("/learn")) });

export const learnContentQueryOptions = (api: ApiClient) => queryOptions({ queryKey: learnKeys.content, queryFn: () => callApi(() => api.GET("/learn/content")) });

export const setLessonWatched = (api: ApiClient, id: string, watched: boolean) =>
  callApi(() => api.PUT("/learn/lessons/{id}/watched", { params: { path: { id } }, body: { watched } }));

type Direction = "up" | "down";

export const createLearnModule = (api: ApiClient, body: ApiSchema<"CreateLearnModule">) => callApi(() => api.POST("/learn/modules", { body }));
export const updateLearnModule = (api: ApiClient, id: string, body: ApiSchema<"UpdateLearnModule">) =>
  callApi(() => api.PUT("/learn/modules/{id}", { params: { path: { id } }, body }));
export const deleteLearnModule = (api: ApiClient, id: string) => callApi(() => api.DELETE("/learn/modules/{id}", { params: { path: { id } } }));
export const moveLearnModule = (api: ApiClient, id: string, direction: Direction) =>
  callApi(() => api.POST("/learn/modules/{id}/move", { params: { path: { id } }, body: { direction } }));
export const createLearnLesson = (api: ApiClient, moduleId: string, body: ApiSchema<"CreateLearnLesson">) =>
  callApi(() => api.POST("/learn/modules/{id}/lessons", { params: { path: { id: moduleId } }, body }));
export const updateLearnLesson = (api: ApiClient, id: string, body: ApiSchema<"UpdateLearnLesson">) =>
  callApi(() => api.PUT("/learn/lessons/{id}", { params: { path: { id } }, body }));
export const deleteLearnLesson = (api: ApiClient, id: string) => callApi(() => api.DELETE("/learn/lessons/{id}", { params: { path: { id } } }));
export const moveLearnLesson = (api: ApiClient, id: string, direction: Direction) =>
  callApi(() => api.POST("/learn/lessons/{id}/move", { params: { path: { id } }, body: { direction } }));

export const TRACK_LABEL = { seller: "Vendedor", manager: "Gerencial" } as const;

export const youtubeEmbedUrl = (videoId: string): string => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
