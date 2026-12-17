import { Hono } from 'hono';
import type { AppEnv } from '../auth';
import type { Db } from '../db';
import { readJson } from '../http';
import { createProject, deleteProject, listProjects, updateProject } from '../projects';

export function projectsRoutes(db: Db) {
  const r = new Hono<AppEnv>();

  r.get('/', async (c) => c.json({ projects: await listProjects(db, c.var.user.id) }));

  r.post('/', async (c) => {
    const project = await createProject(db, c.var.user.id, await readJson(c));
    return c.json({ project }, 201);
  });

  r.patch('/:id', async (c) => {
    const project = await updateProject(db, c.var.user.id, c.req.param('id'), await readJson(c));
    return c.json({ project });
  });

  r.delete('/:id', async (c) => {
    await deleteProject(db, c.var.user.id, c.req.param('id'));
    return c.json({ ok: true });
  });

  return r;
}
