import { serve } from '@hono/node-server';
import { createApp } from './app';
import { config, googleConfigured } from './config';
import { openDb } from './db';
import { migrate } from './migrations';
import { initPush } from './push';
import { startScheduler } from './scheduler';

const db = await openDb();
await migrate(db);
await initPush(db);

const app = createApp(db);
const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
  console.log(`[servidor] Áurea no ar na porta ${info.port} (banco: ${db.kind})`);
  console.log(`[servidor] endereço público: ${config.publicUrl}`);
  if (!googleConfigured) {
    console.warn('[servidor] login com Google não configurado: defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET');
  }
  if (config.isProd && config.allowedEmails.length === 0) {
    console.warn('[servidor] ALLOWED_EMAILS vazio: qualquer conta Google consegue entrar');
  }
});

const stopScheduler = startScheduler(db);

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  stopScheduler();
  server.close();
  await db.close().catch(() => undefined);
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
