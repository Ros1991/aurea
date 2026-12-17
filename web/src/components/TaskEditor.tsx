import { useEffect, useRef, useState, type FormEvent } from 'react';
import { GROUP_LABEL, GROUP_ORDER, isValidTime, minutesOf, SHIFT_LABEL, SHIFTS } from '../../../shared/agenda';
import { api, messageOf } from '../api';
import { addMinutes, nextHalfHour, today } from '../dates';
import type { Project, Shift, Task, TaskInput } from '../types';
import { Modal } from './Modal';

/** O que o editor abre: uma tarefa existente ou uma nova no dia indicado. */
export type EditorTarget = { task: Task } | { date: string };

interface Props {
  target: EditorTarget;
  projects: Project[];
  onSaved: (task: Task) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}

interface Form {
  title: string;
  date: string;
  isPeriod: boolean;
  endDate: string;
  timed: boolean;
  startTime: string;
  endTime: string;
  shift: Shift | '';
  projectId: string;
  note: string;
  done: boolean;
}

function initialForm(target: EditorTarget): Form {
  if ('task' in target) {
    const t = target.task;
    return {
      title: t.title,
      date: t.date,
      isPeriod: t.endDate !== null,
      endDate: t.endDate ?? t.date,
      timed: t.startTime !== null,
      startTime: t.startTime ?? '',
      endTime: t.endTime ?? '',
      shift: t.shift ?? '',
      projectId: t.projectId ?? '',
      note: t.note,
      done: t.done,
    };
  }
  const start = target.date === today() ? nextHalfHour() : '09:00';
  return {
    title: '',
    date: target.date,
    isPeriod: false,
    endDate: target.date,
    timed: true,
    startTime: start,
    endTime: addMinutes(start, 30),
    shift: '',
    projectId: '',
    note: '',
    done: false,
  };
}

export function TaskEditor({ target, projects, onSaved, onDeleted, onClose }: Props) {
  const existing = 'task' in target ? target.task : null;
  const [form, setForm] = useState<Form>(() => initialForm(target));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!existing) titleRef.current?.focus();
  }, [existing]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  // Mudar o início empurra o término junto, mantendo a duração do bloco.
  const setStart = (value: string) =>
    setForm((f) => {
      const keepDuration = isValidTime(f.startTime) && isValidTime(f.endTime) && isValidTime(value);
      const duration = keepDuration ? minutesOf(f.endTime) - minutesOf(f.startTime) : 0;
      return { ...f, startTime: value, endTime: duration > 0 ? addMinutes(value, duration) : f.endTime };
    });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const timed = !form.isPeriod && form.timed && form.startTime !== '';
    const input: TaskInput = {
      title: form.title,
      date: form.date,
      endDate: form.isPeriod ? form.endDate : null,
      startTime: timed ? form.startTime : null,
      endTime: timed && form.endTime ? form.endTime : null,
      shift: timed || form.isPeriod ? null : form.shift || null,
      projectId: form.projectId || null,
      note: form.note,
      done: form.done,
    };
    setSaving(true);
    setError(null);
    try {
      const result = existing ? await api.updateTask(existing.id, input) : await api.createTask(input);
      onSaved(result.task);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing) return;
    setSaving(true);
    setError(null);
    try {
      await api.deleteTask(existing.id);
      onDeleted(existing.id);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  // Projeto arquivado só aparece na lista se a tarefa já estiver nele.
  const selectable = projects.filter((p) => !p.archived || p.id === form.projectId);

  return (
    <Modal title={existing ? 'Editar tarefa' : 'Nova tarefa'} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Tarefa</span>
          <textarea
            ref={titleRef}
            className="input"
            rows={2}
            maxLength={300}
            required
            placeholder="Ex.: Cobrar do Fidel as respostas sobre a Valore"
            value={form.title}
            onChange={(e) => set('title', e.target.value)}
          />
        </label>

        <div className="field-row">
          <label className="field">
            <span>{form.isPeriod ? 'Primeiro dia' : 'Dia'}</span>
            <input
              type="date"
              className="input"
              required
              value={form.date}
              onChange={(e) => set('date', e.target.value)}
            />
          </label>
          {form.isPeriod && (
            <label className="field">
              <span>Último dia</span>
              <input
                type="date"
                className="input"
                required
                min={form.date}
                value={form.endDate}
                onChange={(e) => set('endDate', e.target.value)}
              />
            </label>
          )}
        </div>

        <label className="check-line">
          <input type="checkbox" checked={form.isPeriod} onChange={(e) => set('isPeriod', e.target.checked)} />
          Vale por vários dias (férias, folga)
        </label>

        {!form.isPeriod && (
          <>
            <div className="segmented" role="group" aria-label="Horário">
              <button type="button" aria-pressed={form.timed} onClick={() => set('timed', true)}>
                Com horário
              </button>
              <button type="button" aria-pressed={!form.timed} onClick={() => set('timed', false)}>
                Sem horário
              </button>
            </div>

            {form.timed ? (
              <div className="field-row">
                <label className="field">
                  <span>Início</span>
                  <input
                    type="time"
                    className="input"
                    step={300}
                    required
                    value={form.startTime}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Término</span>
                  <input
                    type="time"
                    className="input"
                    step={300}
                    value={form.endTime}
                    onChange={(e) => set('endTime', e.target.value)}
                  />
                </label>
              </div>
            ) : (
              <label className="field">
                <span>Turno</span>
                <select className="input" value={form.shift} onChange={(e) => set('shift', e.target.value as Shift | '')}>
                  <option value="">Qualquer hora do dia</option>
                  {SHIFTS.map((shift) => (
                    <option key={shift} value={shift}>
                      {SHIFT_LABEL[shift]}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        <label className="field">
          <span>Projeto</span>
          <select className="input" value={form.projectId} onChange={(e) => set('projectId', e.target.value)}>
            <option value="">Sem projeto</option>
            {GROUP_ORDER.map((group) => {
              const items = selectable.filter((p) => p.group === group);
              if (!items.length) return null;
              return (
                <optgroup key={group} label={GROUP_LABEL[group]}>
                  {items.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
        </label>

        <label className="field">
          <span>Observação</span>
          <textarea
            className="input"
            rows={2}
            maxLength={2000}
            placeholder="Prazo, contexto ou de onde a tarefa veio"
            value={form.note}
            onChange={(e) => set('note', e.target.value)}
          />
        </label>

        {existing && (
          <label className="check-line">
            <input type="checkbox" checked={form.done} onChange={(e) => set('done', e.target.checked)} />
            Feito
          </label>
        )}

        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}

        <div className="form-actions">
          {existing &&
            (confirmDelete ? (
              <button type="button" className="btn danger" disabled={saving} onClick={() => void remove()}>
                Confirmar exclusão
              </button>
            ) : (
              <button type="button" className="btn danger ghost" disabled={saving} onClick={() => setConfirmDelete(true)}>
                Excluir
              </button>
            ))}
          <span className="spacer" />
          <button type="button" className="btn" disabled={saving} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
