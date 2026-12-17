import type {
  AuthConfig,
  ChatEvent,
  ChatState,
  Memory,
  Me,
  MeResponse,
  Project,
  ProjectInput,
  PushTestResult,
  Task,
  TaskInput,
} from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'sem_conexao', 'Sem conexão com o servidor. Confira a internet e tente de novo.');
  }
  const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? 'erro', data?.message ?? 'Algo deu errado. Tente de novo.');
  }
  return data as T;
}

/**
 * Manda uma mensagem para a Áurea e entrega a resposta aos poucos, evento por evento.
 * Termina quando chega o evento "fim" ou "erro"; se a conexão cair antes disso, lança um erro.
 */
async function chatSend(text: string, onEvent: (event: ChatEvent) => void): Promise<void> {
  const dropped = () =>
    new ApiError(0, 'conexao_interrompida', 'A conexão caiu no meio da resposta. Vou conferir se ela chegou.');
  let res: Response;
  try {
    res = await fetch('/api/chat/messages', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ text }),
    });
  } catch {
    throw new ApiError(0, 'sem_conexao', 'Sem conexão com o servidor. Confira a internet e tente de novo.');
  }
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new ApiError(res.status, data?.error ?? 'erro', data?.message ?? 'Algo deu errado. Tente de novo.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw dropped();
    }
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    // Cada evento termina com uma linha em branco; o que sobrar fica para o próximo pedaço.
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      for (const line of frame.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const event = JSON.parse(line.slice(5)) as ChatEvent;
        if (event.t === 'fim' || event.t === 'erro') finished = true;
        onEvent(event);
      }
    }
  }
  if (!finished) throw dropped();
}

/** Mensagem pronta para mostrar na tela a partir de qualquer erro. */
export function messageOf(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Algo deu errado. Tente de novo.';
}

type MeSettings = Partial<Pick<Me, 'timezone' | 'notifyLeadMin' | 'morningEnabled' | 'morningTime'>>;

export const api = {
  authConfig: () => request<AuthConfig>('GET', '/auth/config'),
  devLogin: () => request<{ ok: true }>('POST', '/auth/dev', {}),
  logout: () => request<{ ok: true }>('POST', '/auth/logout', {}),

  me: () => request<MeResponse>('GET', '/me'),
  updateMe: (settings: MeSettings) => request<MeResponse>('PATCH', '/me', settings),

  tasks: (from: string, to: string) => request<{ tasks: Task[] }>('GET', `/tasks?from=${from}&to=${to}`),
  createTask: (input: TaskInput) => request<{ task: Task }>('POST', '/tasks', input),
  updateTask: (id: string, input: Partial<TaskInput>) => request<{ task: Task }>('PATCH', `/tasks/${id}`, input),
  deleteTask: (id: string) => request<{ ok: true }>('DELETE', `/tasks/${id}`),

  projects: () => request<{ projects: Project[] }>('GET', '/projects'),
  createProject: (input: ProjectInput) => request<{ project: Project }>('POST', '/projects', input),
  updateProject: (id: string, input: Partial<ProjectInput>) =>
    request<{ project: Project }>('PATCH', `/projects/${id}`, input),
  deleteProject: (id: string) => request<{ ok: true }>('DELETE', `/projects/${id}`),

  pushSubscribe: (subscription: PushSubscriptionJSON) => request<{ ok: true }>('POST', '/push/subscribe', subscription),
  pushUnsubscribe: (endpoint: string) => request<{ ok: true }>('POST', '/push/unsubscribe', { endpoint }),
  pushTest: (delaySeconds: number) => request<PushTestResult>('POST', '/push/test', { delaySeconds }),

  chat: () => request<ChatState>('GET', '/chat'),
  chatSend,
  chatClear: () => request<{ ok: true }>('DELETE', '/chat/messages'),
  memories: () => request<{ memories: Memory[] }>('GET', '/chat/memories'),
  deleteMemory: (id: string) => request<{ ok: true }>('DELETE', `/chat/memories/${id}`),
};
