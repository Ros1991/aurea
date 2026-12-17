import type {
  AuthConfig,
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
};
