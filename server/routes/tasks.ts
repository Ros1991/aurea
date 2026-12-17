import { Hono } from 'hono';
import type { AppEnv } from '../auth';
import type { Db } from '../db';
import { readJson } from '../http';
import { createTask, deleteTask, listTasks, updateTask } from '../tasks';

export function tasksRoutes(db: Db) {
  const r = new Hono<AppEnv>();

  r.get('/', async (c) => {
    const tasks = await listTasks(db, c.var.user.id, c.req.query('from') ?? '', c.req.query('to') ?? '');
    return c.json({ tasks });
  });

  r.post('/', async (c) => {
    const task = await createTask(db, c.var.user.id, await readJson(c));
    return c.json({ task }, 201);
  });

  r.patch('/:id', async (c) => {
    const { task } = await updateTask(db, c.var.user.id, c.req.param('id'), await readJson(c));
    return c.json({ task });
  });

  r.delete('/:id', async (c) => {
    await deleteTask(db, c.var.user.id, c.req.param('id'));
    return c.json({ ok: true });
  });

  return r;
}
