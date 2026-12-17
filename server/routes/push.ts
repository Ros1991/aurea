import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import type { AppEnv } from '../auth';
import type { Db } from '../db';
import { bad, conflict, readJson } from '../http';
import { sendToUser, type PushPayload } from '../push';

// O servidor faz requisições para o endereço que o navegador informa, então só aceita
// os serviços de push conhecidos (Apple, Google, Mozilla e Microsoft).
const PUSH_HOSTS = [
  'push.apple.com',
  'fcm.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
];

function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))
    );
  } catch {
    return false;
  }
}

const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 300;

export function pushRoutes(db: Db) {
  const r = new Hono<AppEnv>();

  r.post('/subscribe', async (c) => {
    const body = await readJson(c);
    const keys = (body.keys ?? {}) as Record<string, unknown>;
    if (!isPushEndpoint(body.endpoint)) throw bad('Este navegador usa um serviço de notificações que não é reconhecido.');
    if (!isKey(keys.p256dh) || !isKey(keys.auth)) throw bad('Inscrição de notificação incompleta.');
    // O mesmo aparelho pode reenviar a inscrição a cada abertura do app; isso só a mantém em dia.
    await db.query(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (endpoint) DO UPDATE
         SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
             user_agent = EXCLUDED.user_agent, last_error = NULL`,
      [randomUUID(), c.var.user.id, body.endpoint, keys.p256dh, keys.auth, (c.req.header('user-agent') ?? '').slice(0, 300)],
    );
    return c.json({ ok: true });
  });

  r.post('/unsubscribe', async (c) => {
    const body = await readJson(c);
    if (typeof body.endpoint !== 'string') throw bad('Inscrição de notificação inválida.');
    await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [
      body.endpoint,
      c.var.user.id,
    ]);
    return c.json({ ok: true });
  });

  // Teste na hora, ou com atraso para a pessoa fechar o app e ver a notificação chegar.
  r.post('/test', async (c) => {
    const body = await readJson(c);
    const userId = c.var.user.id;
    const delay = Math.min(Math.max(Number(body.delaySeconds) || 0, 0), 300);

    if (delay === 0) {
      const payload: PushPayload = {
        title: 'Áurea',
        body: 'Tudo certo: as notificações estão funcionando neste aparelho.',
        tag: 'teste',
        url: '/',
      };
      return c.json(await sendToUser(db, userId, payload, { ttlSeconds: 300 }));
    }

    const rows = await db.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = $1',
      [userId],
    );
    if (rows[0].n === 0) throw conflict('Nenhum aparelho com notificações ativas nesta conta.');
    const payload: PushPayload = {
      title: 'Áurea',
      body: 'Chegou! As notificações funcionam mesmo com o app fechado.',
      tag: 'teste',
      url: '/',
    };
    setTimeout(() => {
      sendToUser(db, userId, payload, { ttlSeconds: 300 }).catch((err) =>
        console.error('[push] falha no teste agendado:', err),
      );
    }, delay * 1000);
    return c.json({ scheduled: true, devices: rows[0].n });
  });

  return r;
}
