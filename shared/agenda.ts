// Regras da agenda usadas tanto no servidor quanto no site.
import type { Group, Shift, Task } from './types';

export const SHIFT_LABEL: Record<Shift, string> = {
  manha: 'Manhã',
  tarde: 'Tarde',
  noite: 'Noite',
};

export const GROUP_LABEL: Record<Group, string> = {
  trabalho: 'Trabalho',
  pessoal: 'Vida pessoal',
  tempo: 'Tempo sem tarefa',
};

export const GROUP_ORDER: Group[] = ['trabalho', 'pessoal', 'tempo'];
export const SHIFTS: Shift[] = ['manha', 'tarde', 'noite'];
export const LEAD_OPTIONS = [0, 5, 10, 15, 30, 60];

export function isValidDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTime(v: unknown): v is string {
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}

export function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/** Manhã até 11:59, tarde até 17:59, noite depois disso. */
export function shiftOfTime(time: string): Shift {
  const m = minutesOf(time);
  if (m < 12 * 60) return 'manha';
  if (m < 18 * 60) return 'tarde';
  return 'noite';
}

/** Turno de uma tarefa: vem do horário quando existe; senão, do turno marcado à mão. */
export function taskShift(t: Pick<Task, 'startTime' | 'shift'>): Shift | null {
  return t.startTime ? shiftOfTime(t.startTime) : t.shift;
}

/**
 * Posição dentro do dia. Tarefas com horário seguem o relógio; tarefas só com turno
 * ficam no fim do turno; tarefas sem horário nem turno ficam no fim do dia.
 */
function sortKey(t: Pick<Task, 'startTime' | 'shift'>): number {
  if (t.startTime) return minutesOf(t.startTime) * 2;
  switch (t.shift) {
    case 'manha':
      return 12 * 60 * 2 - 1;
    case 'tarde':
      return 18 * 60 * 2 - 1;
    case 'noite':
      return 24 * 60 * 2 - 1;
    default:
      return 24 * 60 * 2 + 1;
  }
}

export function compareTasks(a: Task, b: Task): number {
  return (
    a.date.localeCompare(b.date) ||
    sortKey(a) - sortKey(b) ||
    (a.endTime ?? '').localeCompare(b.endTime ?? '') ||
    a.title.localeCompare(b.title, 'pt-BR')
  );
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
