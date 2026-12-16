import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { learnLesson, learnModule } from '@salesforce/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../../src/iam/audit.service.js';
import { learnMediaPath, type LearnMediaKind } from '../../src/learn/learn-media.js';
import { linkLearnVideos, type LearnManifest } from '../../src/learn/learn-video-link.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/** "Aprender" against real PostgreSQL: who sees what, watched marks and editing. */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;
let mediaDir: string;

beforeAll(async () => {
  postgres = await startPostgres();
  mediaDir = await mkdtemp(join(tmpdir(), 'sf-learn-'));
  ctx = await startCommercialApp(postgres, opened, { learnMediaDir: mediaDir });
  // The seed migration ships the first recorded lessons; these tests start from an empty catalogue.
  await ctx.database.handle.db.delete(learnModule);
});
afterAll(async () => {
  await closeAllThenStop(opened, postgres);
  await rm(mediaDir, { recursive: true, force: true });
});

async function putFile(kind: LearnMediaKind, text: string): Promise<string> {
  const bytes = Buffer.from(text, 'utf8');
  const hash = createHash('sha256').update(bytes).digest('hex');
  await writeFile(learnMediaPath(mediaDir, hash, kind), bytes);
  return hash;
}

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
      { id: enter!.id, title: 'Entrar', summary: 'Como entrar.', durationMinutes: 3, videoId: 'abcDEF12345', video: null, watched: false },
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

  it('links server videos by title and serves them only to who may see the lesson', async () => {
    await ctx.database.handle.db.delete(learnModule);
    const imported = content((await ctx.call('manager', 'POST', '/learn/content/import', structure)).body);
    const enter = imported.find((m) => m.track === 'seller')!.lessons.find((l) => l.title === 'Entrar')!;
    const panel = imported.find((m) => m.track === 'manager')!.lessons[0]!;
    await ctx.call('manager', 'PUT', `/learn/lessons/${enter.id}`, { youtubeUrl: 'https://youtu.be/abcDEF12345' });

    const video = await putFile('video', '0123456789');
    const thumbnail = await putFile('thumbnail', 'jpeg-bytes');
    const captions = await putFile('captions', '1\r\n00:00:01,000 --> 00:00:02,500\r\nOlá\r\n');
    const files = { video, thumbnail, captions };
    const manifest: LearnManifest = {
      lessons: [
        { track: 'seller', module: 'PRIMEIROS PASSOS', lesson: 'entrar', ...files },
        { track: 'manager', module: 'Gestao', lesson: 'painel', ...files },
        { track: 'seller', module: 'Primeiros passos', lesson: 'Não existe', ...files },
      ],
    };
    const db = ctx.database.handle.db;
    const audit = new AuditService(db, ctx.clock.fn);
    const first = await linkLearnVideos(db, audit, mediaDir, manifest);
    expect(first).toMatchObject({ linked: 2, unchanged: 0, withServerVideo: 2, withYoutube: 0, withoutVideo: 1 });
    expect(first.skipped).toEqual(['Primeiros passos / Não existe: aula não cadastrada']);
    const [row] = await db.select().from(learnLesson).where(eq(learnLesson.id, enter.id));
    expect(row).toMatchObject({ videoId: null, videoSha256: video, videoBytes: 10, thumbnailSha256: thumbnail, captionsSha256: captions });
    expect(await linkLearnVideos(db, audit, mediaDir, manifest)).toMatchObject({ linked: 0, unchanged: 2 });

    const get = (who: 'seller1' | 'manager' | null, path: string, range?: string) =>
      ctx.app.inject({
        method: 'GET',
        url: `/api/v1/learn/lessons/${path}`,
        headers: { ...(who === null ? {} : { cookie: ctx.cookies[who] }), ...(range === undefined ? {} : { range }) },
      });

    for (const kind of ['video', 'thumbnail', 'captions']) {
      expect((await get(null, `${enter.id}/${kind}`)).statusCode).toBe(401);
      expect((await get('seller1', `${panel.id}/${kind}`)).statusCode).toBe(404);
      expect((await get('manager', `${panel.id}/${kind}`)).statusCode).toBe(200);
    }
    const listed = tracks((await ctx.call('seller1', 'GET', '/learn')).body);
    expect(listed.map((t) => t.track)).toEqual(['seller']);
    expect(JSON.stringify(listed)).not.toContain(panel.id);

    const whole = await get('seller1', `${enter.id}/video`);
    expect([whole.statusCode, whole.headers['content-type'], whole.headers['accept-ranges'], whole.body]).toEqual([200, 'video/mp4', 'bytes', '0123456789']);
    const part = await get('seller1', `${enter.id}/video`, 'bytes=2-5');
    expect([part.statusCode, part.headers['content-range'], part.headers['content-length'], part.body]).toEqual([206, 'bytes 2-5/10', '4', '2345']);
    const beyond = await get('seller1', `${enter.id}/video`, 'bytes=10-');
    expect([beyond.statusCode, beyond.headers['content-range']]).toEqual([416, 'bytes */10']);
    const vtt = await get('seller1', `${enter.id}/captions`);
    expect(vtt.headers['content-type']).toContain('text/vtt');
    expect(vtt.body).toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nOlá\n');
  });
});
