import { beforeEach, describe, expect, it } from "vitest";
import { activePriceException, migrations, replacePriceExceptions, replacePriceTables, runMigrations, versionRowsKey, type SqlDatabase } from "../src/index";
import { openNodeDatabase } from "./node-sqlite-connection";

let db: SqlDatabase;
const exception = { customerCode: 7, tableCode: 3, versionId: 41, validUntilAt: "2026-12-10T02:59:59.999Z" };
const version = { tableCode: versionRowsKey(41), prices: [{ productCode: 1, listPrice: { state: "priced", unitPrice: "7.00", tableCode: 3, versionId: 41 } }] };

beforeEach(async () => {
  db = openNodeDatabase();
  await runMigrations(db, migrations);
});

describe("price version exceptions (PRICEVER-1)", () => {
  it("applies until validUntilAt, then returns to the table prices", async () => {
    await db.transaction((tx) => replacePriceExceptions(tx, [exception], [version], "2026-12-01T12:00:00Z", "2026-12-01T12:00:00Z"));
    expect((await db.transaction((tx) => activePriceException(tx, 7, "2026-12-05T12:00:00Z")))?.versionId).toBe(41);
    expect(await db.transaction((tx) => activePriceException(tx, 7, "2026-12-10T03:00:00Z"))).toBeNull();
    expect(await db.transaction((tx) => activePriceException(tx, 8, "2026-12-05T12:00:00Z"))).toBeNull();
  });

  it("a clock set back before the last server time does not revive an expired choice", async () => {
    await db.transaction((tx) => replacePriceExceptions(tx, [exception], [version], "2026-12-11T00:00:00Z", "2026-12-11T00:00:00Z"));
    expect(await db.transaction((tx) => activePriceException(tx, 7, "2026-12-02T00:00:00Z"))).toBeNull();
  });

  it("lists only the products priced in the version; table prices are untouched and replaced versions disappear", async () => {
    await db.transaction((tx) => replacePriceTables(tx, [{ tableCode: 3, prices: [{ productCode: 2, listPrice: { state: "priced", unitPrice: "9.00", tableCode: 3, versionId: 50 } }] }]));
    await db.transaction((tx) => replacePriceExceptions(tx, [exception], [version], "2026-12-01T12:00:00Z", "2026-12-01T12:00:00Z"));
    const before = await db.transaction((tx) => tx.query<{ n: number }>("SELECT count(*) AS n FROM cache_table_price WHERE table_code = -41"));
    expect(Number(before[0]?.n)).toBe(1);
    await db.transaction((tx) => replacePriceExceptions(tx, [], [], "2026-12-01T12:00:00Z", "2026-12-01T12:00:00Z"));
    const rows = await db.transaction((tx) => tx.query<{ n: number }>("SELECT count(*) AS n FROM cache_table_price WHERE table_code < 0"));
    expect(Number(rows[0]?.n)).toBe(0);
    const kept = await db.transaction((tx) => tx.query<{ n: number }>("SELECT count(*) AS n FROM cache_table_price WHERE table_code = 3"));
    expect(Number(kept[0]?.n)).toBe(1);
  });
});
