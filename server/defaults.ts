import { randomUUID } from 'node:crypto';
import type { Db } from './db';
import type { Group } from '../shared/types';

interface DefaultProject {
  name: string;
  group: Group;
  color: string;
  description: string;
  notify: boolean;
}

// Projetos criados para toda conta nova. Cada pessoa edita, apaga e cria os seus em Ajustes.
const DEFAULT_PROJECTS: DefaultProject[] = [
  {
    name: 'Profissional',
    group: 'trabalho',
    color: '#3B6EA8',
    description: 'Tarefas de trabalho que envolvem todos os projetos.',
    notify: true,
  },
  {
    name: 'Pessoal',
    group: 'pessoal',
    color: '#7A5BA8',
    description: 'Academia, compras, casa e recados.',
    notify: true,
  },
  {
    name: 'Saúde',
    group: 'pessoal',
    color: '#2E8B6E',
    description: 'Terapia, consultas e exames.',
    notify: true,
  },
  {
    name: 'Social',
    group: 'pessoal',
    color: '#C2577A',
    description: 'Confraternizações, jantares, aniversários e apresentações.',
    notify: true,
  },
  {
    name: 'Margem',
    group: 'tempo',
    color: '#8C8273',
    description: 'Tempo de folga proposital, para absorver atrasos.',
    notify: false,
  },
  {
    name: 'Pausa',
    group: 'tempo',
    color: '#B58A4B',
    description: 'Refeições, deslocamentos e arrumar-se.',
    notify: false,
  },
];

export async function createDefaultProjects(db: Db, userId: string): Promise<void> {
  for (const [position, p] of DEFAULT_PROJECTS.entries()) {
    await db.query(
      `INSERT INTO projects (id, user_id, name, grp, color, description, notify, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [randomUUID(), userId, p.name, p.group, p.color, p.description, p.notify, position],
    );
  }
}
