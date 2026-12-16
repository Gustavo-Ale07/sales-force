/** Device side of "Aprender" offline (expo-file-system, expo-network, expo/fetch). Thin: every decision is in `learn-library.ts`. */
import { fetch as expoFetch } from "expo/fetch";
import { Directory, File, FileMode, Paths } from "expo-file-system";
import * as Network from "expo-network";
import { serverCodeHeaders } from "../server/server-connection";
import type { LearnIo } from "./learn-library";

const INDEX = "index.json";
/** A transfer that receives nothing for this long is dropped (its `.part` stays for the next run). */
const IDLE_MS = 60_000;

export function createExpoLearnIo(baseUrl: string): LearnIo {
  const directory = () => {
    const dir = new Directory(Paths.document, "learn");
    dir.create({ intermediates: true, idempotent: true });
    return dir;
  };
  const file = (name: string) => new File(directory(), name);
  const readText = async (name: string) => {
    const target = file(name);
    return target.exists ? target.text() : null;
  };
  return {
    readIndex: () => readText(INDEX),
    readText,
    async writeIndex(text) {
      const target = file(INDEX);
      if (!target.exists) target.create();
      target.write(text);
    },
    async list() {
      return directory()
        .list()
        .map((entry) => entry.name)
        .filter((name) => name !== INDEX);
    },
    async size(name) {
      const target = file(name);
      return target.exists ? target.size : null;
    },
    async append(name, bytes) {
      const target = file(name);
      if (!target.exists) target.create();
      const handle = target.open(FileMode.ReadWrite);
      try {
        handle.offset = handle.size ?? 0;
        handle.writeBytes(bytes);
      } finally {
        handle.close();
      }
    },
    async remove(name) {
      const target = file(name);
      if (target.exists) target.delete();
    },
    async rename(from, to) {
      file(from).rename(to);
    },
    uri: (name) => file(name).uri,
    async request(path, from) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), IDLE_MS);
      };
      arm();
      // Same credentials as the API client: the native session cookie and the server code's key. A 401 here never erases the code.
      const response = await expoFetch(`${baseUrl}${path}`, {
        credentials: "include",
        headers: { ...serverCodeHeaders(), ...(from > 0 ? { Range: `bytes=${from}-` } : {}) },
        signal: controller.signal,
      });
      const reader = response.body?.getReader();
      return {
        status: response.status,
        etag: response.headers.get("etag"),
        async read() {
          arm();
          const chunk = await reader?.read();
          if (controller.signal.aborted) throw new Error("learn media stalled");
          return chunk === undefined || chunk.done ? null : chunk.value;
        },
        cancel() {
          clearTimeout(timer);
          controller.abort();
        },
      };
    },
    async isUnmetered() {
      const { type, isConnected } = await Network.getNetworkStateAsync();
      return isConnected !== false && (type === Network.NetworkStateType.WIFI || type === Network.NetworkStateType.ETHERNET);
    },
  };
}
