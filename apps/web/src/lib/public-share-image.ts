import { useEffect, useState } from "react";

/**
 * Product photos of the public customer page. The server answers them with `Cache-Control: no-store`, so a plain
 * `<img src>` is downloaded again whenever the browser drops its decoded copy (layout changes, a closed sheet, scroll
 * restoration), and a failed re-download used to leave the card without a photo for good. Each photo is therefore
 * downloaded once, kept as a blob for the life of the page and shown from an object URL; a failed download is not
 * remembered, so the next render asks again. No cookie and no server-code header travel with it (public page).
 */
const blobs = new Map<string, Promise<Blob | null>>();

function download(src: string): Promise<Blob | null> {
  const known = blobs.get(src);
  if (known) return known;
  const pending = (async () => {
    try {
      const response = await fetch(src, { credentials: "omit", referrerPolicy: "no-referrer" });
      return response.ok ? await response.blob() : null;
    } catch {
      return null;
    }
  })().then((blob) => {
    if (blob === null) blobs.delete(src);
    return blob;
  });
  blobs.set(src, pending);
  return pending;
}

/** Drops the cached downloads (tests). */
export function clearPublicShareImageCache(): void {
  blobs.clear();
}

export type PublicShareImage = { status: "idle" | "loading" | "failed" } | { status: "ready"; url: string };

/** The photo at `src` as an object URL once downloaded. Without object-URL support the plain address is used. */
export function usePublicShareImage(src: string | null): PublicShareImage {
  const canBlob = typeof URL.createObjectURL === "function";
  const [state, setState] = useState<{ src: string; result: PublicShareImage } | null>(null);

  useEffect(() => {
    if (!src || !canBlob) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void download(src).then((blob) => {
      if (cancelled) return;
      if (blob === null) return setState({ src, result: { status: "failed" } });
      try {
        objectUrl = URL.createObjectURL(blob);
      } catch {
        return setState({ src, result: { status: "failed" } });
      }
      setState({ src, result: { status: "ready", url: objectUrl } });
    });
    return () => {
      cancelled = true;
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [src, canBlob]);

  if (!src) return { status: "idle" };
  if (!canBlob) return { status: "ready", url: src };
  return state?.src === src ? state.result : { status: "loading" };
}
