import { useState, type FormEvent } from 'react';
import { GROUP_LABEL, GROUP_ORDER } from '../../../shared/agenda';
import { api, messageOf } from '../api';
import type { Group, Project, ProjectInput } from '../types';
import { Modal } from './Modal';

const COLORS = [
  '#3B6EA8',
  '#2F8F9D',
  '#2E8B6E',
  '#6B8E3A',
  '#B58A4B',
  '#C2702F',
  '#A8563B',
  '#B8475A',
  '#C2577A',
  '#7A5BA8',
  '#5A5FA8',
  '#8C8273',
];

interface Props {
  /** Projeto em edição, ou null para criar um novo. */
  project: Project | null;
  onSaved: (project: Project) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}

export function ProjectEditor({ project, onSaved, onDeleted, onClose }: Props) {
  const [form, setForm] = useState<Required<ProjectInput>>({
    name: project?.name ?? '',
    group: project?.group ?? 'trabalho',
    color: project?.color ?? COLORS[0],
    description: project?.description ?? '',
    notify: project?.notify ?? true,
    archived: project?.archived ?? false,
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof ProjectInput>(key: K, value: Required<ProjectInput>[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const result = project ? await api.updateProject(project.id, form) : await api.createProject(form);
      onSaved(result.project);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!project) return;
    setSaving(true);
    setError(null);
    try {
      await api.deleteProject(project.id);
      onDeleted(project.id);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  return (
    <Modal title={project ? 'Editar projeto' : 'Novo projeto'} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Nome</span>
          <input
            className="input"
            required
            maxLength={60}
            autoFocus={!project}
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
          />
        </label>

        <label className="field">
          <span>Grupo</span>
          <select className="input" value={form.group} onChange={(e) => set('group', e.target.value as Group)}>
            {GROUP_ORDER.map((group) => (
              <option key={group} value={group}>
                {GROUP_LABEL[group]}
              </option>
            ))}
          </select>
        </label>

        <div className="field">
          <span>Cor</span>
          <div className="swatches" role="radiogroup" aria-label="Cor do projeto">
            {COLORS.map((color) => (
              <button
                type="button"
                key={color}
                role="radio"
                aria-checked={form.color.toLowerCase() === color.toLowerCase()}
                aria-label={`Cor ${color}`}
                className="swatch"
                style={{ background: color }}
                onClick={() => set('color', color)}
              />
            ))}
          </div>
        </div>

        <label className="field">
          <span>O que entra neste projeto</span>
          <textarea
            className="input"
            rows={2}
            maxLength={500}
            placeholder="Ex.: matérias, editoriais, fotos e cobranças da revista"
            value={form.description}
            onChange={(e) => set('description', e.target.value)}
          />
        </label>

        <label className="check-line">
          <input type="checkbox" checked={form.notify} onChange={(e) => set('notify', e.target.checked)} />
          Avisar no horário das tarefas deste projeto
        </label>

        {project && (
          <label className="check-line">
            <input type="checkbox" checked={form.archived} onChange={(e) => set('archived', e.target.checked)} />
            Arquivado (some das listas, mas as tarefas antigas continuam)
          </label>
        )}

        {confirmDelete && (
          <p className="alert">As tarefas deste projeto não são apagadas: elas ficam sem projeto.</p>
        )}
        {error && (
          <p className="alert erro" role="alert">
            {error}
          </p>
        )}

        <div className="form-actions">
          {project &&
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
