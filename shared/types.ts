// Tipos compartilhados entre o servidor e o site.

/** Grupo de um projeto: trabalho, vida pessoal ou tempo sem tarefa (margem e pausa). */
export type Group = 'trabalho' | 'pessoal' | 'tempo';

export type Shift = 'manha' | 'tarde' | 'noite';

export interface Project {
  id: string;
  name: string;
  group: Group;
  color: string;
  description: string;
  /** Se as tarefas deste projeto geram notificação no horário. */
  notify: boolean;
  archived: boolean;
  position: number;
}

export interface Task {
  id: string;
  /** Dia no formato AAAA-MM-DD. */
  date: string;
  /** Último dia, quando a linha é um período (ex.: férias de 18 a 22/12). */
  endDate: string | null;
  /** Horário de início, HH:MM. Nulo quando a tarefa não tem horário fixo. */
  startTime: string | null;
  endTime: string | null;
  /** Turno escolhido à mão; só vale para tarefas sem horário. */
  shift: Shift | null;
  title: string;
  projectId: string | null;
  done: boolean;
  /** Observação: prazo, contexto ou de onde a tarefa veio. */
  note: string;
}

export interface Me {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  timezone: string;
  /** Minutos de antecedência do aviso de cada tarefa. */
  notifyLeadMin: number;
  morningEnabled: boolean;
  morningTime: string;
}

export interface MeResponse {
  user: Me;
  vapidPublicKey: string;
  pushDevices: number;
}

export interface TaskInput {
  date: string;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  shift?: Shift | null;
  title: string;
  projectId?: string | null;
  done?: boolean;
  note?: string;
}

export interface ProjectInput {
  name: string;
  group: Group;
  color: string;
  description?: string;
  notify?: boolean;
  archived?: boolean;
}

export interface PushTestResult {
  scheduled?: boolean;
  devices: number;
  sent?: number;
  removed?: number;
  errors?: string[];
}
