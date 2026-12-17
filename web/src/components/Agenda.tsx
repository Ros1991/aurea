import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compareTasks, isValidDate, SHIFT_LABEL, taskShift } from '../../../shared/agenda';
import { api, messageOf } from '../api';
import { addMonths, dayLabel, daysOfMonth, monthName, shortDate, today, ymOf } from '../dates';
import type { Project, Task } from '../types';
import { Icon } from './Icon';
import { ProjectChip, ProjectDot } from './ProjectChip';
import { TaskEditor, type EditorTarget } from './TaskEditor';

interface Props {
  projects: Project[];
  /** Projeto selecionado no filtro, ou null para mostrar todos. */
  filter: string | null;
  onFilter: (projectId: string | null) => void;
}

function push(map: Map<string, Task[]>, key: string, task: Task) {
  const list = map.get(key);
  if (list) list.push(task);
  else map.set(key, [task]);
}

export function Agenda({ projects, filter, onFilter }: Props) {
  // Uma notificação abre o app já no dia da tarefa (?d=AAAA-MM-DD).
  const [startDate] = useState(() => {
    const d = new URLSearchParams(window.location.search).get('d');
    return isValidDate(d) ? d : today();
  });
  const [ym, setYm] = useState(() => ymOf(startDate));
  const [tasks, setTasks] = useState<Task[]>([]);
  const [status, setStatus] = useState<'carregando' | 'pronto' | 'erro'>('carregando');
  const [error, setError] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const [editing, setEditing] = useState<EditorTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const scrollTo = useRef<string | null>(startDate);

  const days = useMemo(() => daysOfMonth(ym), [ym]);
  const from = days[0];
  const to = days[days.length - 1];
  const now = today();
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const load = useCallback(
    async (quiet: boolean) => {
      if (!quiet) setStatus('carregando');
      try {
        const result = await api.tasks(from, to);
        setTasks(result.tasks);
        setStatus('pronto');
      } catch (err) {
        // Numa atualização silenciosa, um erro passageiro não derruba a tela que já está carregada.
        if (quiet) return;
        setError(messageOf(err));
        setStatus('erro');
      }
    },
    [from, to],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // Ao voltar para o app (outra aba, celular desbloqueado), busca o que mudou em outro aparelho.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    if (status !== 'pronto' || !scrollTo.current) return;
    const target = document.getElementById(`dia-${scrollTo.current}`);
    scrollTo.current = null;
    target?.scrollIntoView({ block: 'start' });
  }, [status, tasks]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const changeMonth = (delta: number) => {
    setYm(addMonths(ym, delta));
    window.scrollTo({ top: 0 });
  };

  const goToday = () => {
    if (ym === ymOf(now)) {
      document.getElementById(`dia-${now}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } else {
      scrollTo.current = now;
      setYm(ymOf(now));
    }
  };

  const toggle = async (task: Task) => {
    const done = !task.done;
    const apply = (value: boolean) =>
      setTasks((list) => list.map((t) => (t.id === task.id ? { ...t, done: value } : t)));
    apply(done);
    try {
      await api.updateTask(task.id, { done });
    } catch (err) {
      apply(task.done);
      setNotice(messageOf(err));
    }
  };

  const onSaved = (task: Task) => {
    setTasks((list) => {
      const rest = list.filter((t) => t.id !== task.id);
      const inMonth = task.date <= to && (task.endDate ?? task.date) >= from;
      return inMonth ? [...rest, task].sort(compareTasks) : rest;
    });
    if (task.date < from || task.date > to) setNotice(`Tarefa salva em ${dayLabel(task.date)}.`);
    setEditing(null);
  };

  const onDeleted = (id: string) => {
    setTasks((list) => list.filter((t) => t.id !== id));
    setEditing(null);
  };

  // Tarefas de um dia e períodos (ex.: férias) que passam por ele, já com os filtros aplicados.
  const { byDay, periodsByDay, counts } = useMemo(() => {
    const byDay = new Map<string, Task[]>();
    const periodsByDay = new Map<string, Task[]>();
    const counts = new Map<string, { done: number; total: number }>();
    for (const task of tasks) {
      if (filter && task.projectId !== filter) continue;
      if (task.endDate) {
        if (hideDone && task.done) continue;
        for (const day of days) {
          if (task.date <= day && task.endDate >= day) push(periodsByDay, day, task);
        }
        continue;
      }
      const count = counts.get(task.date) ?? { done: 0, total: 0 };
      count.total++;
      if (task.done) count.done++;
      counts.set(task.date, count);
      if (!(hideDone && task.done)) push(byDay, task.date, task);
    }
    return { byDay, periodsByDay, counts };
  }, [tasks, filter, hideDone, days]);

  const visibleDays = days.filter((day) => byDay.has(day) || periodsByDay.has(day) || counts.has(day) || day === now);
  const newTaskDate = ym === ymOf(now) ? now : from;
  const activeProjects = projects.filter((p) => !p.archived);

  return (
    <div className="agenda">
      <header className="agenda-head">
        <div className="month-nav">
          <button type="button" className="icon-btn" aria-label="Mês anterior" onClick={() => changeMonth(-1)}>
            <Icon name="anterior" />
          </button>
          <h1>
            {monthName(ym)} <span>{ym.slice(0, 4)}</span>
          </h1>
          <button type="button" className="icon-btn" aria-label="Próximo mês" onClick={() => changeMonth(1)}>
            <Icon name="proximo" />
          </button>
          <button type="button" className="btn small" onClick={goToday}>
            Hoje
          </button>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className={`icon-btn only-mobile${hideDone ? ' on' : ''}`}
            aria-pressed={hideDone}
            aria-label="Ocultar tarefas feitas"
            title={hideDone ? 'Mostrar as tarefas feitas' : 'Ocultar as tarefas feitas'}
            onClick={() => setHideDone(!hideDone)}
          >
            <Icon name={hideDone ? 'olhoFechado' : 'olho'} />
          </button>
          <label className="toggle-inline only-desktop">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
            Ocultar feitas
          </label>
          <button type="button" className="btn primary only-desktop" onClick={() => setEditing({ date: newTaskDate })}>
            <Icon name="mais" size={18} /> Nova tarefa
          </button>
        </div>
      </header>

      {activeProjects.length > 0 && (
        <div className="filter-chips only-mobile" role="group" aria-label="Filtrar por projeto">
          <button type="button" className="filter-chip" aria-pressed={filter === null} onClick={() => onFilter(null)}>
            Todos
          </button>
          {activeProjects.map((p) => (
            <button
              type="button"
              key={p.id}
              className="filter-chip"
              aria-pressed={filter === p.id}
              onClick={() => onFilter(filter === p.id ? null : p.id)}
            >
              <ProjectDot color={p.color} />
              {p.name}
            </button>
          ))}
        </div>
      )}

      {status === 'carregando' && (
        <p className="state" role="status">
          Carregando as tarefas…
        </p>
      )}

      {status === 'erro' && (
        <div className="state">
          <p>{error}</p>
          <button type="button" className="btn" onClick={() => void load(false)}>
            Tentar de novo
          </button>
        </div>
      )}

      {status === 'pronto' && (
        <>
          <div className="col-head only-wide" aria-hidden="true">
            <span>Horário</span>
            <span>Turno</span>
            <span>Tarefa</span>
            <span>Projeto</span>
            <span>Observação</span>
          </div>

          {visibleDays.length === 0 && (
            <div className="state">
              <p>{filter ? 'Nenhuma tarefa deste projeto neste mês.' : 'Nenhuma tarefa neste mês ainda.'}</p>
              <button type="button" className="btn primary" onClick={() => setEditing({ date: newTaskDate })}>
                <Icon name="mais" size={18} /> Nova tarefa
              </button>
            </div>
          )}

          {visibleDays.map((day) => {
            const dayTasks = byDay.get(day) ?? [];
            const periods = periodsByDay.get(day) ?? [];
            const count = counts.get(day);
            const isToday = day === now;
            return (
              <section key={day} id={`dia-${day}`} className={`day${isToday ? ' today' : ''}${day < now ? ' past' : ''}`}>
                <div className="day-head">
                  <h2>{dayLabel(day)}</h2>
                  {isToday && <span className="badge">Hoje</span>}
                  {count && (
                    <span className="day-count">
                      {count.done} de {count.total} {count.total === 1 ? 'feita' : 'feitas'}
                    </span>
                  )}
                  <button
                    type="button"
                    className="icon-btn day-add"
                    aria-label={`Nova tarefa em ${dayLabel(day)}`}
                    onClick={() => setEditing({ date: day })}
                  >
                    <Icon name="mais" />
                  </button>
                </div>

                {periods.map((period) => (
                  <button type="button" key={period.id} className="period" onClick={() => setEditing({ task: period })}>
                    <span className="period-title">{period.title}</span>
                    <span className="period-range">
                      {shortDate(period.date)} a {shortDate(period.endDate ?? period.date)}
                    </span>
                  </button>
                ))}

                {dayTasks.length > 0 && (
                  <div className="rows">
                    {dayTasks.map((task) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        project={task.projectId ? projectById.get(task.projectId) : undefined}
                        onToggle={() => void toggle(task)}
                        onEdit={() => setEditing({ task })}
                      />
                    ))}
                  </div>
                )}

                {dayTasks.length === 0 && periods.length === 0 && (
                  <p className="empty-day">
                    {count ? 'Tudo feito por aqui.' : isToday ? 'Nada marcado para hoje.' : 'Nada marcado.'}
                  </p>
                )}
              </section>
            );
          })}
        </>
      )}

      <button type="button" className="fab only-mobile" aria-label="Nova tarefa" onClick={() => setEditing({ date: newTaskDate })}>
        <Icon name="mais" size={26} />
      </button>

      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      {editing && (
        <TaskEditor
          target={editing}
          projects={projects}
          onSaved={onSaved}
          onDeleted={onDeleted}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

interface RowProps {
  task: Task;
  project: Project | undefined;
  onToggle: () => void;
  onEdit: () => void;
}

function TaskRow({ task, project, onToggle, onEdit }: RowProps) {
  const shift = taskShift(task);
  const time = task.startTime ? `${task.startTime}${task.endTime ? `–${task.endTime}` : ''}` : null;
  return (
    <div className={`row${task.done ? ' done' : ''}`}>
      <button
        type="button"
        className="check"
        role="checkbox"
        aria-checked={task.done}
        aria-label={`Feito: ${task.title}`}
        onClick={onToggle}
      >
        <span className="check-box">
          <Icon name="feito" size={16} />
        </span>
      </button>
      <button type="button" className="row-main" onClick={onEdit} aria-label={`Editar: ${task.title}`}>
        <span className="c-time">
          {time ?? (
            <>
              <span className="only-wide">—</span>
              <span className="not-wide">{shift ? SHIFT_LABEL[shift] : 'Sem horário'}</span>
            </>
          )}
        </span>
        <span className="c-shift">{shift ? SHIFT_LABEL[shift] : '—'}</span>
        <span className="c-title">{task.title}</span>
        <span className="c-project">{project && <ProjectChip project={project} />}</span>
        <span className="c-note">{task.note}</span>
      </button>
    </div>
  );
}
