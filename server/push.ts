import { generateVAPIDKeys, sendNotification } from 'web-push';
import { config } from './config';
import type { Db } from './db';

export interface PushPayload {
  title: string;
  body: string;
  /** Notificações com a mesma tag se substituem em vez de empilhar. */
  tag?: string;
  /** Página aberta ao tocar na notificação. */
  url?: string;
}

export interface PushResult {
  devices: number;
  sent: number;
  removed: number;
  errors: string[];
}

interface Vapid {
  subject: string;
  publicKey: string;
  privateKey: string;
}

let vapid: Vapid | null = null;

/**
 * Prepara as chaves VAPID, que identificam este servidor para os serviços de push.
 * Vêm das variáveis de ambiente quando definidas; senão são geradas uma única vez e guardadas
 * no banco. Elas não podem mudar: os aparelhos já inscritos ficam presos à chave pública.
 */
export async function initPush(db: Db): Promise<void> {
  let publicKey = config.vapidPublicKey;
  let privateKey = config.vapidPrivateKey;

  if (!publicKey || !privateKey) {
    const rows = await db.query<{ key: string; value: string }>(
      `SELECT key, value FROM app_config WHERE key IN ('vapid_public', 'vapid_private')`,
    );
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    publicKey = stored.get('vapid_public') ?? '';
    privateKey = stored.get('vapid_private') ?? '';
    if (!publicKey || !privateKey) {
      const keys = generateVAPIDKeys();
      publicKey = keys.publicKey;
      privateKey = keys.privateKey;
      await db.query(
        `INSERT INTO app_config (key, value) VALUES ('vapid_public', $1), ('vapid_private', $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [publicKey, privateKey],
      );
      console.log('[push] chaves VAPID geradas e guardadas no banco');
    }
  }

  const subject =
    config.vapidSubject ||
    (config.publicUrl.startsWith('https://') ? config.publicUrl : 'mailto:contato@aurea.invalid');
  vapid = { subject, publicKey, privateKey };
}

export function vapidPublicKey(): string {
  if (!vapid) throw new Error('initPush ainda não rodou');
  return vapid.publicKey;
}

function statusOf(err: unknown): number {
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' ? status : 0;
}

/** Envia uma notificação para todos os aparelhos da pessoa. Inscrições que o serviço de push diz não existirem mais são apagadas. */
export async function sendToUser(
  db: Db,
  userId: string,
  payload: PushPayload,
  opts: { ttlSeconds?: number } = {},
): Promise<PushResult> {
  if (!vapid) throw new Error('initPush ainda não rodou');
  const vapidDetails = vapid;
  const subs = await db.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1',
    [userId],
  );
  const result: PushResult = { devices: subs.length, sent: 0, removed: 0, errors: [] };

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { vapidDetails, TTL: opts.ttlSeconds ?? 3600, urgency: 'high', timeout: 15000 },
        );
        result.sent++;
        await db.query(
          'UPDATE push_subscriptions SET last_success_at = now(), last_error = NULL WHERE id = $1',
          [sub.id],
        );
      } catch (err) {
        const status = statusOf(err);
        if (status === 404 || status === 410) {
          await db.query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
          result.removed++;
          return;
        }
        const reason = status
          ? `o serviço de push respondeu HTTP ${status}`
          : err instanceof Error
            ? err.message
            : 'erro desconhecido';
        result.errors.push(reason);
        await db.query('UPDATE push_subscriptions SET last_error = $2 WHERE id = $1', [sub.id, reason]);
      }
    }),
  );

  if (result.errors.length) console.error(`[push] falhas ao enviar: ${result.errors.join('; ')}`);
  return result;
}
