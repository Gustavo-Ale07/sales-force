import type { SqlDatabase } from "@salesforce/mobile-db";
import { createReferenceSource } from "../offline/reference-source";
import { createOfflineSessionStore } from "../offline/session";
import { account } from "../test-doubles";
import type { ApiClient } from "./api";

// The mobile package carries no @types/node: the Node calls used here are typed locally (same approach as visible-text-rules.test.ts).
declare const __dirname: string;
interface NodeFs {
  readdirSync(dir: string): string[];
  readFileSync(path: string, encoding: "utf8"): string;
  statSync(path: string): { isDirectory(): boolean };
}
interface NodePath {
  join(...parts: string[]): string;
  relative(from: string, to: string): string;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readdirSync, readFileSync, statSync } = require("fs") as NodeFs;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join, relative } = require("path") as NodePath;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

const SRC = join(__dirname, "..");
const LOCAL_DB = join(SRC, "..", "..", "..", "packages", "mobile-db", "src");

describe("the management panel stays out of the sync and of the device", () => {
  it("only the panel's own port names the /management routes", () => {
    const files = sources(SRC).filter((path) => readFileSync(path, "utf8").includes('"/management'));
    expect(files.map((path) => relative(SRC, path).replace(/\\/g, "/"))).toEqual(["data/management.ts"]);
  });

  it("only the portfolio's own port names /portfolio", () => {
    const files = sources(SRC).filter((path) => readFileSync(path, "utf8").includes('"/portfolio'));
    expect(files.map((path) => relative(SRC, path).replace(/\\/g, "/"))).toEqual(["data/portfolio.ts"]);
  });

  it("the ports and screens holding these answers import nothing that stores", () => {
    const holders = sources(SRC).filter((path) => /(data[\\/](management|portfolio)\.ts|ui[\\/](management-[a-z-]+|portfolio-screen|use-remote)\.tsx?)$/.test(path));
    expect(holders.length).toBeGreaterThan(8);
    const storage = /from "[^"]*(mobile-db|expo-sqlite|expo-secure-store|expo-file-system|async-storage|\/offline\/|\/db\/|last-choice|image-store)[^"]*"/;
    expect(holders.filter((path) => storage.test(readFileSync(path, "utf8")))).toEqual([]);
  });

  it("nothing in the sync, the local database code or the local schema refers to the panel", () => {
    const scanned = [...sources(join(SRC, "offline")), ...sources(join(SRC, "db")), ...sources(LOCAL_DB)];
    expect(scanned.length).toBeGreaterThan(20);
    const names = /data\/(management|portfolio)|["'`]\/(management|portfolio)|Management(Month|Customers|Regions|Commission|Seller)|MyPortfolio|getManagement|getMyPortfolio/;
    expect(scanned.filter((path) => names.test(readFileSync(path, "utf8")))).toEqual([]);
  });

  it("no sync source reads /management", async () => {
    const asked: string[] = [];
    const answer = async (path: string) => {
      asked.push(path);
      return { error: {}, response: { ok: false, status: 500, headers: new Headers() } as Response };
    };
    const source = createReferenceSource({ GET: answer, POST: answer } as unknown as ApiClient);

    for (const method of Object.values(source)) {
      if (typeof method !== "function") continue;
      try {
        await (method as (...args: unknown[]) => unknown)([1]);
      } catch {
        // every read fails here; only the paths asked matter
      }
    }

    expect(asked.length).toBeGreaterThan(5);
    expect(asked.filter((path) => /management|portfolio/.test(path))).toEqual([]);
  });

  it("the remembered session keeps `managementPanel`", async () => {
    const rows = new Map<string, string>();
    const store = createOfflineSessionStore(memoryMeta(rows), { now: () => new Date("2026-11-30T12:00:00Z") } as never);

    await store.remember({ ...account, role: "manager", managementPanel: true });

    expect((await store.load())?.account.managementPanel).toBe(true);
  });
});

/** Just enough of the key/value table behind `getMeta`/`setMeta`. */
function memoryMeta(rows: Map<string, string>): SqlDatabase {
  const db = {
    execute: async (_sql: string, params: unknown[] = []) => {
      rows.set(String(params[0]), String(params[1]));
    },
    query: async (_sql: string, params: unknown[] = []) => {
      const value = rows.get(String(params[0]));
      return value === undefined ? [] : [{ value }];
    },
    transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
  };
  return db as unknown as SqlDatabase;
}
