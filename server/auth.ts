import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { config, googleConfigured } from './config';
import type { Db } from './db';
import { createDefaultProjects } from './defaults';
import { readJson } from './http';

const SESSION_COOKIE = 'aurea_session';
const STATE_COOKIE = 'aurea_oauth_state';
const SESSION_DAYS = 180;
const REDIRECT_PATH = '/api/auth/google/callback';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  timezone: string;
  notify_lead_min: number;
  morning_enabled: boolean;
  morning_time: string;
}

export type AppEnv = { Variables: { user: UserRow } };

const USER_COLS =
  'u.id, u.email, u.name, u.picture, u.timezone, u.notify_lead_min, u.morning_enabled, u.morning_time';

// ---------- Sessões ----------
// O cookie guarda um token aleatório; o banco guarda só o hash dele.

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

async function startSession(c: Context, db: Db, userId: string): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3))`,
    [hashToken(token), userId, SESSION_DAYS],
  );
  setSessionCookie(c, token);
}

/** Empurra a validade da sessão para frente a cada visita, para ninguém ser deslogado usando o app. */
export async function renewSession(c: Context, db: Db): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return;
  await db.query(
    `UPDATE sessions SET expires_at = now() + make_interval(days => $2) WHERE token_hash = $1`,
    [hashToken(token), SESSION_DAYS],
  );
  setSessionCookie(c, token);
}

export function requireUser(db: Db) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const rows = token
      ? await db.query<UserRow>(
          `SELECT ${USER_COLS}
             FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = $1 AND s.expires_at > now()`,
          [hashToken(token)],
        )
      : [];
    if (!rows[0]) {
      return c.json({ error: 'nao_autenticado', message: 'Entre na sua conta para continuar.' }, 401);
    }
    c.set('user', rows[0]);
    await next();
  });
}

// ---------- Contas ----------

function isAllowed(email: string): boolean {
  return config.allowedEmails.length === 0 || config.allowedEmails.includes(email.toLowerCase());
}

interface Identity {
  sub: string | null;
  email: string;
  name: string;
  picture: string | null;
}

async function upsertUser(db: Db, who: Identity): Promise<string> {
  const email = who.email.toLowerCase();
  const found = await db.query<{ id: string }>(
    `SELECT id FROM users WHERE ($1::text IS NOT NULL AND google_sub = $1) OR email = $2
      ORDER BY (google_sub IS NOT DISTINCT FROM $1) DESC
      LIMIT 1`,
    [who.sub, email],
  );
  if (found[0]) {
    await db.query(
      `UPDATE users SET google_sub = COALESCE($2, google_sub), email = $3, name = $4, picture = $5 WHERE id = $1`,
      [found[0].id, who.sub, email, who.name, who.picture],
    );
    return found[0].id;
  }
  const id = randomUUID();
  await db.query(`INSERT INTO users (id, google_sub, email, name, picture) VALUES ($1, $2, $3, $4, $5)`, [
    id,
    who.sub,
    email,
    who.name,
    who.picture,
  ]);
  await createDefaultProjects(db, id);
  return id;
}

// ---------- Login com Google (fluxo de redirecionamento, que funciona dentro do app instalado no iPhone) ----------

async function exchangeGoogleCode(code: string): Promise<Identity> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      redirect_uri: config.publicUrl + REDIRECT_PATH,
      grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) throw new Error(`o Google recusou o código de login (HTTP ${res.status})`);
  const data = (await res.json()) as { id_token?: unknown };
  if (typeof data.id_token !== 'string') throw new Error('resposta do Google sem id_token');

  // O id_token chegou direto do Google por HTTPS, então basta conferir os campos dele.
  const payload = data.id_token.split('.')[1] ?? '';
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
  const issuers = ['https://accounts.google.com', 'accounts.google.com'];
  if (claims.aud !== config.googleClientId) throw new Error('id_token emitido para outro aplicativo');
  if (typeof claims.iss !== 'string' || !issuers.includes(claims.iss)) throw new Error('emissor inesperado');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < Date.now()) throw new Error('id_token vencido');
  if (typeof claims.sub !== 'string' || typeof claims.email !== 'string') throw new Error('id_token incompleto');
  if (claims.email_verified !== true && claims.email_verified !== 'true') {
    throw new Error('e-mail do Google não verificado');
  }
  return {
    sub: claims.sub,
    email: claims.email,
    name: typeof claims.name === 'string' && claims.name ? claims.name : claims.email.split('@')[0],
    picture: typeof claims.picture === 'string' ? claims.picture : null,
  };
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function authRoutes(db: Db) {
  const r = new Hono();
  const backToSite = (c: Context, error?: string) =>
    c.redirect(`${config.publicUrl}/${error ? `?erro=${error}` : ''}`);

  r.get('/config', (c) =>
    c.json({ google: googleConfigured, devLogin: config.devLogin, contactEmail: config.contactEmail }),
  );

  r.get('/google/start', (c) => {
    if (!googleConfigured) return backToSite(c, 'google_nao_configurado');
    const state = randomBytes(24).toString('base64url');
    setCookie(c, STATE_COOKIE, state, {
      httpOnly: true,
      secure: config.isProd,
      sameSite: 'Lax',
      path: '/api/auth',
      maxAge: 600,
    });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', config.googleClientId);
    url.searchParams.set('redirect_uri', config.publicUrl + REDIRECT_PATH);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('prompt', 'select_account');
    return c.redirect(url.toString());
  });

  r.get('/google/callback', async (c) => {
    const expected = getCookie(c, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: '/api/auth' });
    if (!googleConfigured) return backToSite(c, 'google_nao_configurado');
    if (c.req.query('error')) return backToSite(c, 'login_cancelado');

    const code = c.req.query('code');
    const state = c.req.query('state');
    if (!code || !state || !expected || !sameText(state, expected)) return backToSite(c, 'login_invalido');

    let who: Identity;
    try {
      who = await exchangeGoogleCode(code);
    } catch (err) {
      console.error('[login] falha na troca com o Google:', err instanceof Error ? err.message : err);
      return backToSite(c, 'login_falhou');
    }
    if (!isAllowed(who.email)) return backToSite(c, 'email_nao_autorizado');

    const userId = await upsertUser(db, who);
    await startSession(c, db, userId);
    return backToSite(c);
  });

  // Login de desenvolvimento: só existe fora de produção, para testar sem configurar o Google.
  r.post('/dev', async (c) => {
    if (!config.devLogin) return c.json({ error: 'nao_encontrado', message: 'Rota não encontrada.' }, 404);
    const body = await readJson(c);
    const email = typeof body.email === 'string' && body.email.includes('@') ? body.email : 'dev@localhost';
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Pessoa de Teste';
    const userId = await upsertUser(db, { sub: null, email, name, picture: null });
    await startSession(c, db, userId);
    return c.json({ ok: true });
  });

  r.post('/logout', async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  return r;
}
