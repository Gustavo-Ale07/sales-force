import { useEffect, useState } from "react";
import type { ImageFileSystem } from "../images/image-fs";

/** The last code the seller chose per order field ("carrier", "negotiation", "top"). A code only: nothing sensitive. */
export interface LastChoiceStore {
  get(field: string): Promise<number | null>;
  set(field: string, code: number): Promise<void>;
}

const FILE = "last-choice.json";

/** On the app-private preferences directory. A missing or unreadable file is "no last choice", never an error. */
export function createLastChoiceStore(fs: ImageFileSystem): LastChoiceStore {
  const read = async (): Promise<Record<string, number>> => {
    try {
      const value = JSON.parse((await fs.readText(FILE)) ?? "{}") as unknown;
      if (typeof value !== "object" || value === null) return {};
      return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
    } catch {
      return {};
    }
  };
  let lock: Promise<unknown> = Promise.resolve();
  return {
    get: async (field) => (await read())[field] ?? null,
    set: (field, code) => {
      const next = lock.then(async () => fs.writeText(FILE, JSON.stringify({ ...(await read()), [field]: code })));
      lock = next.catch(() => undefined);
      return next.catch(() => undefined);
    },
  };
}

let store: LastChoiceStore | null = null;

/** Wired once at app start; without it (tests) nothing is remembered. */
export function setLastChoiceStore(next: LastChoiceStore | null): void {
  store = next;
}

/** The remembered code of a field plus the function that remembers a new one. */
export function useLastChoice(field: string): readonly [number | null, (code: number) => void] {
  const [last, setLast] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    void store?.get(field).then((code) => {
      if (alive) setLast(code);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [field]);
  return [
    last,
    (code) => {
      setLast(code);
      void store?.set(field, code);
    },
  ];
}
