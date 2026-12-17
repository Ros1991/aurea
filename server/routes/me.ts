import { Hono } from 'hono';
import { isValidTime, LEAD_OPTIONS } from '../../shared/agenda';
import type { Me, MeResponse } from '../../shared/types';
import { renewSession, type AppEnv, type UserRow } from '../auth';
import type { Db } from '../db';
import { bad, readJson } from '../http';
import { vapidPublicKey } from '../push';
import { isValidTimeZone } from '../time';

function toMe(u: UserRow): Me {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    picture: u.picture,
    timezone: u.timezone,
    notifyLeadMin: u.notify_lead_min,
    morningEnabled: u.morning_enabled,
    morningTime: u.morning_time,
  };
}

async function respond(db: Db, user: UserRow): Promise<MeResponse> {
  const rows = await db.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id = $1',
    [user.id],
  );
  return { user: toMe(user), vapidPublicKey: vapidPublicKey(), pushDevices: rows[0].n };
}

export function meRoutes(db: Db) {
  const r = new Hono<AppEnv>();

  r.get('/', async (c) => {
    await renewSession(c, db);
    return c.json(await respond(db, c.var.user));
  });

  r.patch('/', async (c) => {
    const body = await readJson(c);
    const next: UserRow = { ...c.var.user };
    const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);

    if (has('timezone')) {
      if (!isValidTimeZone(body.timezone)) throw bad('Fuso horário inválido.');
      next.timezone = body.timezone;
    }
    if (has('notifyLeadMin')) {
      if (typeof body.notifyLeadMin !== 'number' || !LEAD_OPTIONS.includes(body.notifyLeadMin)) {
        throw bad('Antecedência inválida.');
      }
      next.notify_lead_min = body.notifyLeadMin;
    }
    if (has('morningEnabled')) {
      if (typeof body.morningEnabled !== 'boolean') throw bad('Opção inválida.');
      next.morning_enabled = body.morningEnabled;
    }
    if (has('morningTime')) {
      if (!isValidTime(body.morningTime)) throw bad('Horário do bom-dia inválido.');
      next.morning_time = body.morningTime;
    }

    await db.query(
      `UPDATE users SET timezone = $2, notify_lead_min = $3, morning_enabled = $4, morning_time = $5 WHERE id = $1`,
      [next.id, next.timezone, next.notify_lead_min, next.morning_enabled, next.morning_time],
    );
    return c.json(await respond(db, next));
  });

  return r;
}
