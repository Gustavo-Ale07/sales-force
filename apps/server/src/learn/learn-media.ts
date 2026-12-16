import { createReadStream, type ReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The lesson files of "Aprender": `<sha256>.mp4|jpg|srt` in one persistent directory of the host, outside the repository and the image.
 * A name comes only from the hash kept in the database (constrained to 64 hex digits there), never from a request.
 */
export const LEARN_MEDIA_EXTENSIONS = { video: 'mp4', thumbnail: 'jpg', captions: 'srt' } as const;
export type LearnMediaKind = keyof typeof LEARN_MEDIA_EXTENSIONS;

export const learnMediaPath = (dir: string, sha256: string, kind: LearnMediaKind): string => join(dir, `${sha256}.${LEARN_MEDIA_EXTENSIONS[kind]}`);

/** `null` when the file is not there (the lesson is recorded but the file is not). */
export async function learnFileSize(path: string): Promise<number | null> {
  try {
    const found = await stat(path);
    return found.isFile() ? found.size : null;
  } catch {
    return null;
  }
}

export const readLearnFile = (path: string): Promise<Buffer> => readFile(path);
export const openLearnFile = (path: string, range: ByteRange): ReadStream => createReadStream(path, { start: range.start, end: range.end });

export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * One `Range: bytes=…` interval over a file of `size` bytes: `null` = serve the whole file (no header, or a form that is not one
 * interval), `'unsatisfiable'` = 416.
 */
export function parseRange(header: string | undefined, size: number): ByteRange | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (match === null) return null;
  const [, first = '', last = ''] = match;
  if (first === '' && last === '') return null;
  if (first === '') {
    const length = Number(last);
    return length === 0 ? 'unsatisfiable' : { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(first);
  if (start >= size) return 'unsatisfiable';
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  return end < start ? null : { start, end };
}

/** SubRip to WebVTT, the only caption format a browser reads. */
export function srtToVtt(srt: string): string {
  const body = srt
    .replace(/^\p{Cf}+/u, '') // the byte order mark
    .replace(/\r\n?/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    .trim();
  return `WEBVTT\n\n${body}\n`;
}
