import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDb } from '@salesforce/db';
import { parseApiEnv } from './config/api-env.js';
import { AuditService } from './iam/audit.service.js';
import { LearnManifestSchema, linkLearnVideos } from './learn/learn-video-link.js';
import { systemClock } from './platform/tokens.js';
import { runMain } from './process.js';

/**
 * Operator tool: `node dist/learn-videos.js` inside the API container. Reads `manifest.json` from LEARN_MEDIA_DIR and links the files
 * there to the lessons (see `learn/learn-video-link.ts`). Safe to run again: what is already linked is left as it is.
 */
runMain('learn-videos', async () => {
  const env = parseApiEnv(process.env);
  if (env.LEARN_MEDIA_DIR === undefined) throw new Error('LEARN_MEDIA_DIR is required.');
  const manifest = LearnManifestSchema.parse(JSON.parse(await readFile(join(env.LEARN_MEDIA_DIR, 'manifest.json'), 'utf8')));
  const db = createDb(env.DATABASE_URL.reveal(), { max: 2, applicationName: 'salesforce-learn-videos' });
  try {
    const report = await linkLearnVideos(db.db, new AuditService(db.db, systemClock), env.LEARN_MEDIA_DIR, manifest);
    process.stdout.write(
      [
        `ligadas agora: ${report.linked}`,
        `já ligadas: ${report.unchanged}`,
        `aulas com vídeo do servidor: ${report.withServerVideo}`,
        `aulas com link do YouTube: ${report.withYoutube}`,
        `aulas sem vídeo: ${report.withoutVideo}`,
        ...report.skipped.map((line) => `PENDENTE ${line}`),
        '',
      ].join('\n'),
    );
    if (report.skipped.length > 0) process.exitCode = 1;
  } finally {
    await db.close();
  }
});
