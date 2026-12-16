/**
 * "Aprender" offline: the catalogue, the lesson files and the "watched" marks kept on the phone. Pure logic; the device
 * (files, network, HTTP) comes in through `LearnIo` (`learn-library-io.ts`).
 *
 * Index invariant: while `tracks` is null, any file left on the phone belongs to the seller track.
 */
import type { LearnTracks } from "@salesforce/contracts";
import { ApiRequestError } from "./api";
import type { LearnPort } from "./learn";

export type LearnTrackData = LearnTracks["tracks"][number];
export type LearnLessonData = LearnTrackData["modules"][number]["lessons"][number];

/** One answer of a media route: `read` gives the next piece, `null` at the end. */
export interface MediaResponse {
  readonly status: number;
  readonly etag: string | null;
  read(): Promise<Uint8Array | null>;
  cancel(): void;
}

export interface LearnIo {
  readIndex(): Promise<string | null>;
  readText(name: string): Promise<string | null>;
  writeIndex(text: string): Promise<void>;
  /** Media file names (the index is not one of them). */
  list(): Promise<string[]>;
  size(name: string): Promise<number | null>;
  append(name: string, bytes: Uint8Array): Promise<void>;
  remove(name: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  uri(name: string): string;
  /** `path` is relative to the API base; `from` > 0 asks for the rest of the file (`Range`). */
  request(path: string, from: number): Promise<MediaResponse>;
  /** Wi-Fi (or cable): the only networks the automatic download uses. */
  isUnmetered(): Promise<boolean>;
}

export interface LearnFilesState {
  readonly video: string | null;
  readonly thumbnail: string | null;
  readonly captions: string | null;
}

export interface LearnState {
  /** `null` = nothing known on this phone yet. */
  readonly tracks: LearnTrackData[] | null;
  /** By lesson id; only what is completely on the phone. */
  readonly files: Readonly<Record<string, LearnFilesState>>;
  readonly downloading: { readonly done: number; readonly total: number } | null;
}

export interface LearnAccount {
  readonly id: string;
  readonly role: string;
}

export interface LearnLibrary {
  subscribe(listener: () => void): () => void;
  snapshot(): LearnState;
  /** The signed-in account: reads what this phone has for it; another account's manager lessons are deleted. */
  use(account: LearnAccount): Promise<void>;
  /** Sends pending marks and reads the catalogue again. Without network the phone's copy stays. Throws on an expired session. */
  refresh(): Promise<void>;
  /** The automatic run (after login and "Sincronizar"): downloads on Wi-Fi only, never throws. */
  sync(): Promise<void>;
  /** "Baixar aulas": any network. `false` = something could not be downloaded. */
  download(firstLessonId?: string): Promise<boolean>;
  setWatched(lessonId: string, watched: boolean): Promise<void>;
  /** The .vtt text of a downloaded lesson. */
  captions(lessonId: string): Promise<string | null>;
  /** Sign-out, expired or wiped session: manager files and the index of the catalogue leave the phone. */
  leave(): Promise<void>;
}

interface Index {
  accountId: string | null;
  tracks: LearnTrackData[] | null;
  marks: Record<string, boolean>;
}

const EMPTY: LearnState = { tracks: null, files: {}, downloading: null };
const WRITE_EVERY = 512 * 1024;
const NETWORK_CHECK_EVERY = 4 * 1024 * 1024;
const MAX_FAILURES_IN_A_ROW = 3;
const SAFE_NAME = /^[A-Za-z0-9_-]+$/;

const lessonsOf = (tracks: readonly LearnTrackData[]): LearnLessonData[] => tracks.flatMap((track) => track.modules.flatMap((module) => module.lessons));

interface Wanted {
  readonly name: string;
  readonly path: string;
  /** Known size (video): the transfer can resume and is checked. */
  readonly bytes: number | null;
  readonly version: string;
  readonly kind: keyof LearnFilesState;
}

function filesOf(lesson: LearnLessonData): Wanted[] {
  const video = lesson.video;
  if (video === null || video === undefined) return [];
  const base = `/learn/lessons/${encodeURIComponent(lesson.id)}`;
  const wanted: Wanted[] = [{ kind: "video", name: `${video.version}.mp4`, path: `${base}/video`, bytes: video.bytes, version: video.version }];
  if (video.thumbnailVersion) wanted.push({ kind: "thumbnail", name: `${video.thumbnailVersion}.jpg`, path: `${base}/thumbnail`, bytes: null, version: video.thumbnailVersion });
  if (video.captionsVersion) wanted.push({ kind: "captions", name: `${video.captionsVersion}.vtt`, path: `${base}/captions`, bytes: null, version: video.captionsVersion });
  return wanted.filter((file) => SAFE_NAME.test(file.version));
}

const allowed = (tracks: readonly LearnTrackData[], role: string): LearnTrackData[] => tracks.filter((track) => role !== "seller" || track.track === "seller");

export function createLearnLibrary({ port, io }: { port: LearnPort; io: LearnIo }): LearnLibrary {
  let index: Index | null = null;
  let account: LearnAccount | null = null;
  let state: LearnState = EMPTY;
  const listeners = new Set<() => void>();
  /** Bumped on leave and on account change: work started before it stops touching the phone. */
  let generation = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let flushing: Promise<void> = Promise.resolve();
  let running: Promise<boolean> | null = null;
  let manual = false;
  let preferred: string | undefined;
  let active: MediaResponse | null = null;

  const publish = (next: Partial<LearnState>) => {
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener();
  };

  /** `use` and `leave` never overlap. */
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work, work);
    queue = result.catch(() => undefined);
    return result;
  };

  async function load(): Promise<Index> {
    if (index !== null) return index;
    let read: Index | null = null;
    try {
      const text = await io.readIndex();
      const parsed = text === null ? null : (JSON.parse(text) as Partial<Index>);
      if (parsed !== null && typeof parsed === "object") read = { accountId: parsed.accountId ?? null, tracks: parsed.tracks ?? null, marks: parsed.marks ?? {} };
    } catch {
      read = null;
    }
    if (read === null) {
      // No index, or an unreadable one: whose files these are is unknown, so none stays.
      for (const name of await io.list()) await io.remove(name);
      read = { accountId: null, tracks: null, marks: {} };
    }
    index ??= read;
    return index;
  }

  const persist = async (): Promise<void> => {
    if (index !== null) await io.writeIndex(JSON.stringify(index));
  };

  async function prune(keep: readonly LearnTrackData[]): Promise<void> {
    const names = new Set(lessonsOf(keep).flatMap(filesOf).flatMap((file) => [file.name, `${file.name}.part`]));
    for (const name of await io.list()) if (!names.has(name)) await io.remove(name);
  }

  async function present(file: Wanted): Promise<boolean> {
    const size = await io.size(file.name);
    return size !== null && (file.bytes === null || size === file.bytes);
  }

  async function publishFiles(): Promise<void> {
    const at = generation;
    const tracks = state.tracks;
    const files: Record<string, LearnFilesState> = {};
    for (const lesson of lessonsOf(tracks ?? [])) {
      const found: { -readonly [K in keyof LearnFilesState]: string | null } = { video: null, thumbnail: null, captions: null };
      for (const file of filesOf(lesson)) if (await present(file)) found[file.kind] = io.uri(file.name);
      files[lesson.id] = found;
    }
    if (at === generation) publish({ files });
  }

  /** The visible catalogue: cut by role, pending marks over the server's answer. */
  function show(): void {
    const tracks = index?.tracks ?? null;
    if (tracks === null || account === null) return publish({ tracks: null });
    const marks = index?.marks ?? {};
    publish({
      tracks: allowed(tracks, account.role).map((track) => ({
        ...track,
        modules: track.modules.map((module) => ({ ...module, lessons: module.lessons.map((lesson) => ({ ...lesson, watched: marks[lesson.id] ?? lesson.watched })) })),
      })),
    });
  }

  async function stopDownload(): Promise<void> {
    active?.cancel();
    await running?.catch(() => false);
  }

  /** Drops the catalogue, keeping on the phone only the seller track's files. */
  async function forget(current: Index): Promise<void> {
    generation += 1;
    await stopDownload();
    if (current.tracks !== null) {
      await prune(current.tracks.filter((track) => track.track === "seller"));
      current.tracks = null;
      await persist();
    }
    publish(EMPTY);
  }

  function flush(): Promise<void> {
    const send = async () => {
      const current = await load();
      const at = generation;
      for (const [lessonId, watched] of Object.entries(current.marks)) {
        if (at !== generation || account === null) return;
        try {
          await port.setWatched(lessonId, watched);
        } catch (error) {
          if (!(error instanceof ApiRequestError)) throw error;
          if (error.status === 401) throw error;
          if (error.isNetwork) return;
          if (error.status !== 404) continue;
        }
        if (at !== generation || current.marks[lessonId] !== watched) continue;
        // Sent: the server's answer is now the phone's answer.
        for (const lesson of lessonsOf(current.tracks ?? [])) if (lesson.id === lessonId) lesson.watched = watched;
        delete current.marks[lessonId];
        await persist();
      }
    };
    flushing = flushing.then(send, send);
    return flushing;
  }

  async function refresh(): Promise<void> {
    if (account === null) return;
    const at = generation;
    try {
      await flush();
      const answer = await port.tracks();
      const current = await load();
      if (at !== generation || account === null) return;
      current.tracks = allowed(answer.tracks, account.role).map((track) => ({
        ...track,
        modules: track.modules.map((module) => ({ ...module, lessons: module.lessons.map((lesson) => ({ ...lesson, videoId: lesson.videoId ?? null, video: lesson.video ?? null })) })),
      }));
      await persist();
      await prune(current.tracks);
      show();
      await publishFiles();
    } catch (error) {
      // Offline or server trouble with a copy on the phone: the copy serves.
      if (state.tracks === null || (error instanceof ApiRequestError && error.status === 401)) throw error;
    }
  }

  /** One file: resumes its `.part` and gives it the final name only with the right size. */
  async function fetchFile(file: Wanted, at: number): Promise<boolean> {
    if (await present(file)) return true;
    const part = `${file.name}.part`;
    let from = file.bytes === null ? 0 : ((await io.size(part)) ?? 0);
    if (file.bytes === null || from > file.bytes) {
      await io.remove(part);
      from = 0;
    }
    if (file.bytes === null || from < file.bytes) {
      const response = await io.request(file.path, from);
      if (at !== generation) {
        response.cancel();
        return false;
      }
      active = response;
      const pending: Uint8Array[] = [];
      let held = 0;
      let sinceCheck = 0;
      const write = async () => {
        if (held === 0 || at !== generation) return;
        const joined = new Uint8Array(held);
        let offset = 0;
        for (const piece of pending) {
          joined.set(piece, offset);
          offset += piece.length;
        }
        pending.length = 0;
        held = 0;
        await io.append(part, joined);
      };
      try {
        const replaced = file.kind === "video" && response.etag !== null && response.etag !== `"${file.version}"`;
        if (response.status === 416 || replaced) await io.remove(part);
        if ((response.status !== 200 && response.status !== 206) || replaced) throw new Error(`learn media ${response.status}`);
        // The whole file came back: what was there is replaced, not continued.
        if (response.status === 200) await io.remove(part);
        for (;;) {
          const chunk = await response.read();
          if (at !== generation) return false;
          if (chunk === null) break;
          pending.push(chunk);
          held += chunk.length;
          sinceCheck += chunk.length;
          if (held >= WRITE_EVERY) await write();
          if (sinceCheck >= NETWORK_CHECK_EVERY) {
            sinceCheck = 0;
            if (!manual && !(await io.isUnmetered())) return false;
          }
        }
      } finally {
        await write();
        response.cancel();
        active = null;
      }
    }
    if (at !== generation) return false;
    const size = await io.size(part);
    if (size === null || (file.bytes !== null && size !== file.bytes)) {
      if (size !== null && file.bytes !== null && size > file.bytes) await io.remove(part);
      throw new Error("learn media incomplete");
    }
    await io.remove(file.name);
    await io.rename(part, file.name);
    return true;
  }

  async function downloadAll(at: number): Promise<boolean> {
    const lessons = lessonsOf(state.tracks ?? []).filter((lesson) => filesOf(lesson).length > 0);
    const missing: LearnLessonData[] = [];
    for (const lesson of lessons) {
      for (const file of filesOf(lesson)) {
        if (await present(file)) continue;
        missing.push(lesson);
        break;
      }
    }
    let failed = 0;
    let inARow = 0;
    let done = 0;
    const total = missing.length;
    while (missing.length > 0 && inARow < MAX_FAILURES_IN_A_ROW) {
      if (at !== generation || (!manual && !(await io.isUnmetered()))) return false;
      const first = missing.findIndex((lesson) => lesson.id === preferred);
      const [lesson] = missing.splice(Math.max(first, 0), 1);
      publish({ downloading: { done, total } });
      let complete = true;
      for (const file of filesOf(lesson!)) {
        try {
          if (!(await fetchFile(file, at))) return false;
        } catch {
          complete = false;
        }
      }
      if (complete) {
        inARow = 0;
      } else {
        failed += 1;
        inARow += 1;
      }
      done += 1;
      if (at === generation) await publishFiles();
    }
    return failed === 0;
  }

  /** One transfer at a time; a tap during the automatic run lifts its Wi-Fi limit. */
  function start(byTap: boolean, firstLessonId?: string): Promise<boolean> {
    if (byTap) {
      manual = true;
      preferred = firstLessonId;
    }
    if (running !== null) return running;
    const at = generation;
    const run = downloadAll(at).finally(() => {
      running = null;
      manual = false;
      preferred = undefined;
      if (at === generation) publish({ downloading: null });
    });
    running = run;
    return run;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => state,
    use: (next) =>
      serial(async () => {
        const current = await load();
        if (account?.id === next.id && account.role === next.role) return;
        if (current.accountId !== next.id) {
          await forget(current);
          current.marks = {};
          current.accountId = next.id;
          await persist();
        }
        account = next;
        show();
        await publishFiles();
      }),
    async refresh() {
      await queue;
      await refresh();
    },
    async sync() {
      try {
        await queue;
        await refresh();
        if (await io.isUnmetered()) await start(false);
      } catch {
        // silent: the next login or "Sincronizar" tries again
      }
    },
    async download(firstLessonId) {
      await queue;
      try {
        return await start(true, firstLessonId);
      } catch {
        return false;
      }
    },
    async setWatched(lessonId, watched) {
      const current = await load();
      current.marks[lessonId] = watched;
      await persist();
      show();
      await flush();
      show();
    },
    async captions(lessonId) {
      const uri = state.files[lessonId]?.captions;
      if (!uri) return null;
      const lesson = lessonsOf(state.tracks ?? []).find((item) => item.id === lessonId);
      const file = lesson === undefined ? undefined : filesOf(lesson).find((item) => item.kind === "captions");
      return file === undefined ? null : io.readText(file.name);
    },
    leave: () =>
      serial(async () => {
        account = null;
        await forget(await load());
      }),
  };
}
