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

/** O que a Áurea mexeu durante uma resposta; aparece como um resumo embaixo da mensagem dela. */
export type ChatActionKind =
  | 'criada'
  | 'alterada'
  | 'feita'
  | 'reaberta'
  | 'movida'
  | 'apagada'
  | 'projeto'
  | 'lembranca'
  | 'esquecida'
  | 'financas';

export interface ChatAction {
  kind: ChatActionKind;
  title: string;
  /** Dia da tarefa (AAAA-MM-DD), quando a ação é sobre uma tarefa. */
  date?: string;
  /** Identificador da tarefa, para a agenda conseguir destacá-la na tela. */
  id?: string;
}

export interface ChatChanged {
  tasks: boolean;
  projects: boolean;
  memories: boolean;
  /** A Áurea mexeu nas finanças (anotou um gasto, mudou uma conta ou uma meta). */
  finance?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions: ChatAction[];
  createdAt: string;
}

/** Por que a conversa está desligada: falta a chave da IA ou falta a lista de quem pode entrar. */
export type ChatOffReason = 'sem_chave';

export interface ChatState {
  enabled: boolean;
  reason: ChatOffReason | null;
  messages: ChatMessage[];
}

/** Algo que a Áurea guardou sobre a pessoa para usar nas próximas conversas. */
export interface Memory {
  id: string;
  content: string;
  createdAt: string;
}

/** Eventos que o servidor manda enquanto a Áurea responde. */
export type ChatEvent =
  | { t: 'texto'; d: string }
  /** A resposta parcial foi descartada: o texto na tela volta a ser este. */
  | { t: 'recomecar'; texto: string }
  /** A Áurea está usando uma ferramenta (ex.: "Olhando a agenda"). */
  | { t: 'acao'; rotulo: string }
  /** Uma ferramenta acabou de mudar alguma coisa: a tela já pode mostrar, sem esperar o fim da resposta. */
  | { t: 'mudou'; actions: ChatAction[]; changed: ChatChanged }
  | {
      t: 'fim';
      userMessage: ChatMessage;
      message: ChatMessage;
      changed: ChatChanged;
    }
  | { t: 'erro'; message: string };

export interface PushTestResult {
  scheduled?: boolean;
  devices: number;
  sent?: number;
  removed?: number;
  errors?: string[];
}
