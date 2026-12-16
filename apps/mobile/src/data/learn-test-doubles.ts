/** Fake server and phone of "Aprender" for the tests. */
import type { LearnTracks } from "@salesforce/contracts";
import { ApiRequestError } from "./api";
import type { LearnPort } from "./learn";
import { createLearnLibrary, type LearnIo, type LearnLessonData } from "./learn-library";

export const lesson = (id: string, version: string, summary = "Login e senha."): LearnLessonData => ({
  id,
  title: `Aula ${id}`,
  summary,
  durationMinutes: 3,
  videoId: null,
  video: { version, bytes: 10, thumbnailVersion: version.replace("v", "t"), captionsVersion: version.replace("v", "c") },
  watched: false,
});

export const tracksOf = (content: { seller?: LearnLessonData[]; manager?: LearnLessonData[] }): LearnTracks => ({
  tracks: (["seller", "manager"] as const).flatMap((track) => {
    const lessons = content[track] ?? [];
    return lessons.length === 0 ? [] : [{ track, modules: [{ id: `m-${track}`, title: "Comece aqui", lessons }] }];
  }),
});

const network = () => new ApiRequestError({ status: 0, message: "network" });

export function fakeLearn(tracks: LearnTracks = tracksOf({ seller: [lesson("l1", "v1")] })) {
  const server = {
    tracks,
    offline: false,
    marked: [] as [string, boolean][],
    port: {
      async tracks() {
        if (server.offline) throw network();
        return JSON.parse(JSON.stringify(server.tracks)) as LearnTracks;
      },
      async setWatched(id: string, watched: boolean) {
        if (server.offline) throw network();
        server.marked.push([id, watched]);
      },
    } as LearnPort,
  };
  const device = {
    wifi: true,
    /** The connection drops after this many bytes of a video. */
    cutVideoAt: null as number | null,
    index: null as string | null,
    files: new Map<string, Uint8Array>(),
    requests: [] as [string, number][],
    io: undefined as unknown as LearnIo,
  };
  device.io = {
    readIndex: async () => device.index,
    writeIndex: async (text) => {
      device.index = text;
    },
    readText: async (name) => (device.files.has(name) ? "WEBVTT\n" : null),
    list: async () => [...device.files.keys()],
    size: async (name) => device.files.get(name)?.length ?? null,
    async append(name, bytes) {
      device.files.set(name, new Uint8Array([...(device.files.get(name) ?? []), ...bytes]));
    },
    remove: async (name) => {
      device.files.delete(name);
    },
    async rename(from, to) {
      device.files.set(to, device.files.get(from)!);
      device.files.delete(from);
    },
    uri: (name) => `file:///${name}`,
    async request(path, from) {
      if (server.offline) throw network();
      device.requests.push([path, from]);
      const video = path.endsWith("/video");
      const cut = video ? device.cutVideoAt : null;
      const pieces = [new Uint8Array(cut ?? 10 - from)];
      return {
        status: from > 0 ? 206 : 200,
        etag: null,
        async read() {
          const next = pieces.shift();
          if (next !== undefined) return next;
          if (cut !== null) throw network();
          return null;
        },
        cancel: () => undefined,
      };
    },
    isUnmetered: async () => device.wifi,
  };
  return { library: createLearnLibrary({ port: server.port, io: device.io }), device, server };
}
