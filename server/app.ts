import { existsSync } from 'node:fs';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { authRoutes, requireUser, type AppEnv } from './auth';
import { config } from './config';
import type { Db } from './db';
import { financeRoutes } from './finance/routes';
import { HttpError } from './http';
import { chatRoutes } from './routes/chat';
import { meRoutes } from './routes/me';
import { projectsRoutes } from './routes/projects';
import { pushRoutes } from './routes/push';
import { tasksRoutes } from './routes/tasks';

const SITE_DIR = './web/dist';

export function createApp(db: Db) {
  const app = new Hono<AppEnv>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status);
    console.error('[servidor] erro inesperado:', err);
    return c.json({ error: 'erro_interno', message: 'Algo deu errado do nosso lado. Tente de novo.' }, 500);
  });

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
  });

  // A API usa cookie de sessão: só aceita alterações vindas do próprio site.
  const allowedOrigins = new Set([new URL(config.publicUrl).origin]);
  if (!config.isProd) {
    allowedOrigins.add(`http://localhost:${config.port}`);
    allowedOrigins.add('http://localhost:5173');
  }
  app.use('/api/*', async (c, next) => {
    const method = c.req.method;
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const origin = c.req.header('origin');
      if (origin && !allowedOrigins.has(origin)) {
        return c.json({ error: 'origem_invalida', message: 'Origem não permitida.' }, 403);
      }
    }
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.route('/api/auth', authRoutes(db));

  const priv = new Hono<AppEnv>();
  priv.use('*', requireUser(db));
  priv.route('/me', meRoutes(db));
  priv.route('/tasks', tasksRoutes(db));
  priv.route('/projects', projectsRoutes(db));
  priv.route('/push', pushRoutes(db));
  priv.route('/chat', chatRoutes(db));
  priv.route('/finance', financeRoutes(db));
  app.route('/api', priv);

  app.all('/api/*', (c) => c.json({ error: 'nao_encontrado', message: 'Rota não encontrada.' }, 404));

  // Em produção o mesmo servidor entrega o site já compilado.
  if (existsSync(`${SITE_DIR}/index.html`)) {
    app.use('*', async (c, next) => {
      await next();
      // Arquivos em /assets têm hash no nome e podem ficar em cache para sempre. O resto
      // (página, service worker, manifesto) é sempre revalidado, para as atualizações chegarem.
      c.header(
        'Cache-Control',
        c.req.path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    });
    app.use('*', serveStatic({ root: SITE_DIR }));
    app.get('*', serveStatic({ path: `${SITE_DIR}/index.html` }));
  } else {
    app.get('*', (c) =>
      c.text('Servidor da Áurea no ar. No desenvolvimento, abra o site em http://localhost:5173', 404),
    );
  }

  return app;
}
