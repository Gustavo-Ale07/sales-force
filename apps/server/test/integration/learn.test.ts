import { learnModule } from '@salesforce/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/** "Aprender" against real PostgreSQL: who sees what, watched marks and editing. */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  // The seed migration ships the first recorded lessons; these tests start from an empty catalogue.
  await ctx.database.handle.db.delete(learnModule);
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

interface Lesson {
  id: string;
  title: string;
  videoId: string | null;
  watched?: boolean;
}
interface ModuleBody {
  id: string;
  track: string;
  title: string;
  lessons: Lesson[];
}
const content = (body: unknown): ModuleBody[] => (body as { modules: ModuleBody[] }).modules;
const tracks = (body: unknown): { track: string; modules: ModuleBody[] }[] => (body as { tracks: { track: string; modules: ModuleBody[] }[] }).tracks;

const structure = {
  modules: [
    { track: 'seller', title: 'Primeiros passos', lessons: [{ title: 'Entrar', summary: 'Como entrar.', durationMinutes: 3 }, { title: 'Menu' }] },
    { track: 'manager', title: 'Gestão', lessons: [{ title: 'Painel' }] },
  ],
};

describe('Aprender', () => {
  it('imports the structure once, shows only lessons with a video, keeps the manager track to managers and marks per account', async () => {
    await ctx.call('manager', 'POST', '/learn/content/import', structure);
    const again = await ctx.call('manager', 'POST', '/learn/content/import', structure);
    const modules = content(again.body);
    expect(modules.map((m) => m.title).sort()).toEqual(['Gestão', 'Primeiros passos']);
    // No video yet: nothing to watch.
    expect(tracks((await ctx.call('manager', 'GET', '/learn')).body)).toEqual([]);

    const seller = modules.find((m) => m.track === 'seller')!;
    const manager = modules.find((m) => m.track === 'manager')!;
    const [enter, menu] = seller.lessons;
    const panel = manager.lessons[0]!;
    await ctx.call('manager', 'PUT', `/learn/lessons/${enter!.id}`, { youtubeUrl: 'https://youtu.be/abcDEF12345' });
    await ctx.call('admin', 'PUT', `/learn/lessons/${panel.id}`, { youtubeUrl: 'https://www.youtube.com/watch?v=ZZZZZZZZZZ1&t=3' });

    const asSeller = tracks((await ctx.call('seller1', 'GET', '/learn')).body);
    expect(asSeller.map((t) => t.track)).toEqual(['seller']);
    expect(asSeller[0]!.modules[0]!.lessons).toEqual([
      { id: enter!.id, title: 'Entrar', summary: 'Como entrar.', durationMinutes: 3, videoId: 'abcDEF12345', watched: false },
    ]);
    expect(tracks((await ctx.call('manager', 'GET', '/learn')).body).map((t) => t.track)).toEqual(['seller', 'manager']);

    expect((await ctx.call('seller1', 'PUT', `/learn/lessons/${enter!.id}/watched`, { watched: true })).status).toBe(200);
    // A lesson without a video, or of the manager track, does not exist for a seller.
    expect((await ctx.call('seller1', 'PUT', `/learn/lessons/${menu!.id}/watched`, { watched: true })).status).toBe(404);
    expect((await ctx.call('seller1', 'PUT', `/learn/lessons/${panel.id}/watched`, { watched: true })).status).toBe(404);
    const marked = async (who: 'seller1' | 'manager') => tracks((await ctx.call(who, 'GET', '/learn')).body)[0]!.modules[0]!.lessons[0]!.watched;
    expect(await marked('seller1')).toBe(true);
    expect(await marked('manager')).toBe(false);
    await ctx.call('seller1', 'PUT', `/learn/lessons/${enter!.id}/watched`, { watched: false });
    expect(await marked('seller1')).toBe(false);
  });

  it('refuses anything that is not YouTube, reorders, deletes, audits and keeps a seller out of editing', async () => {
    const before = content((await ctx.call('manager', 'GET', '/learn/content')).body);
    const seller = before.find((m) => m.track === 'seller')!;
    const bad = await ctx.call('manager', 'PUT', `/learn/lessons/${seller.lessons[0]!.id}`, { youtubeUrl: 'https://evil.example/watch?v=abcDEF12345' });
    expect(bad.status).toBe(400);
    expect((await ctx.call('seller1', 'GET', '/learn/content')).status).toBe(403);

    const movedUp = content((await ctx.call('manager', 'POST', `/learn/lessons/${seller.lessons[1]!.id}/move`, { direction: 'up' })).body);
    expect(movedUp.find((m) => m.id === seller.id)!.lessons.map((l) => l.title)).toEqual(['Menu', 'Entrar']);

    const after = content((await ctx.call('manager', 'DELETE', `/learn/modules/${seller.id}`)).body);
    expect(after.map((m) => m.track)).toEqual(['manager']);
    const audited = await ctx.database.handle.pool.query("select count(*)::int as n from audit_log where action = 'learn.content_changed'");
    expect((audited.rows[0] as { n: number }).n).toBeGreaterThan(3);
  });
});
