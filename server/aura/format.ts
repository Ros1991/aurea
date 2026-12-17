import type { Task } from '../../shared/types';

const WEEKDAYS_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

export function weekdayIndex(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** "qui" para 2026-12-17. */
export function weekdayShort(date: string): string {
  return WEEKDAYS_SHORT[weekdayIndex(date)];
}

/**
 * Uma tarefa do jeito que a Áurea a enxerga: com os mesmos nomes de campo que ela usa para
 * criar e alterar, o projeto pelo nome e sem os campos vazios (cada campo a mais custa na conta).
 */
export function describeTask(task: Task, projectName: Map<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = { id: task.id, dia: task.date, semana: weekdayShort(task.date) };
  if (task.endDate) out.ultimo_dia = task.endDate;
  if (task.startTime) out.inicio = task.startTime;
  if (task.endTime) out.fim = task.endTime;
  if (!task.startTime && task.shift) out.turno = task.shift;
  out.titulo = task.title;
  const project = task.projectId ? projectName.get(task.projectId) : undefined;
  if (project) out.projeto = project;
  out.feito = task.done;
  if (task.note) out.observacao = task.note;
  return out;
}
