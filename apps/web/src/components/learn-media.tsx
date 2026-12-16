import type { ApiSchema } from "@salesforce/contracts/client";
import { SkeletonLines } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { useApi } from "../lib/app-context";
import { learnMediaQueryOptions } from "../lib/learn";
import { QueryError } from "./query-error";

type Video = ApiSchema<"LearnVideo">;

/** Blob URL of a downloaded file, revoked when the file changes or the component leaves. */
function useObjectUrl(blob: Blob | undefined): string | null {
  const [state, setState] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (blob === undefined || typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(blob);
    let alive = true;
    queueMicrotask(() => {
      if (alive) setState({ blob, url });
    });
    return () => {
      alive = false;
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  return state !== null && state.blob === blob ? state.url : null;
}

/** Decorative: the lesson title is written next to it. `fallback` stays while loading, without a thumbnail or on failure. */
export function LearnThumbnail({ lessonId, version, fallback, className = "h-[54px] w-24 rounded object-cover" }: { lessonId: string; version: string | null; fallback: ReactNode; className?: string }) {
  const api = useApi();
  const url = useObjectUrl(useQuery(learnMediaQueryOptions(api, lessonId, "thumbnail", version)).data);
  if (url === null) return fallback;
  return <img src={url} alt="" className={`shrink-0 ${className}`} />;
}

interface PlayerProps {
  lessonId: string;
  title: string;
  video: Video;
  /** Came from the previous lesson: starts by itself (a browser that refuses leaves the play button). */
  autoPlay?: boolean;
  onEnded?: () => void;
  onPlay?: () => void;
  /** Drawn over the video. */
  overlay?: ReactNode;
}

export function LearnVideoPlayer({ lessonId, title, video, autoPlay = false, onEnded, onPlay, overlay }: PlayerProps) {
  const api = useApi();
  const file = useQuery(learnMediaQueryOptions(api, lessonId, "video", video.version));
  // Poster and captions are extras: the lesson plays without them.
  const poster = useObjectUrl(useQuery(learnMediaQueryOptions(api, lessonId, "thumbnail", video.thumbnailVersion)).data);
  const captions = useObjectUrl(useQuery(learnMediaQueryOptions(api, lessonId, "captions", video.captionsVersion)).data);
  const src = useObjectUrl(file.data);
  const [unplayable, setUnplayable] = useState(false);

  if (file.isError || unplayable) {
    return (
      <QueryError
        error={file.error}
        title="Não foi possível carregar o vídeo"
        retrying={file.isRefetching}
        onRetry={() => {
          setUnplayable(false);
          void file.refetch();
        }}
      />
    );
  }
  if (src === null) {
    return (
      <div aria-busy="true" className="aspect-video w-full rounded-lg bg-surface-3 p-3">
        <SkeletonLines lines={3} label="Carregando vídeo…" />
      </div>
    );
  }
  return (
    <div className="relative">
    {/* The track is there whenever the lesson has captions (subtitles, off until the user turns them on). */}
    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
    <video
      src={src}
      autoPlay={autoPlay}
      onPlay={onPlay}
      onEnded={(event) => {
        // The overlay is not part of a full screen video.
        if (document.fullscreenElement === event.currentTarget) void document.exitFullscreen?.();
        onEnded?.();
      }}
      poster={poster ?? undefined}
      aria-label={title}
      controls
      playsInline
      preload="metadata"
      onError={() => setUnplayable(true)}
      className="block aspect-video w-full rounded-lg bg-surface-3"
    >
      {captions === null ? null : <track kind="subtitles" srcLang="pt-BR" label="Português" src={captions} />}
    </video>
    {overlay}
    </div>
  );
}
