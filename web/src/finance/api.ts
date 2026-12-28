import type {
  BillInput,
  CategoryReport,
  FinBill,
  FinCategory,
  FinEntry,
  FinRule,
  FinSettings,
  FinSummary,
  GoalInput,
  GoalMove,
  ImportPreview,
  ImportRecord,
  ImportResult,
  NoteInput,
} from '../../../shared/finance';
import { ApiError } from '../api';

// Chamadas do módulo financeiro. Ficam separadas das da agenda para os dois lados não se misturarem.

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/finance${path}`, {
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

export interface BankFile {
  name: string;
  /** Conteúdo do arquivo em base64. */
  data: string;
}

/** Lê o arquivo escolhido pela pessoa. Ele vai para o servidor como está, sem conversão. */
export function readBankFile(file: File): Promise<BankFile> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não consegui ler o arquivo.'));
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ name: file.name, data: url.slice(url.indexOf(',') + 1) });
    };
    reader.readAsDataURL(file);
  });
}

export type SettingsInput = Partial<
  Pick<
    FinSettings,
    'startDate' | 'openingBalance' | 'closingDay' | 'dueDay' | 'salaryDay' | 'everydayEstimate' | 'setupDone'
  >
>;

export const fin = {
  enabled: () => request<{ enabled: boolean }>('GET', ''),
  summary: (month?: string) => request<FinSummary>('GET', `/summary${month ? `?month=${month}` : ''}`),
  updateSettings: (body: SettingsInput) => request<{ settings: FinSettings }>('PATCH', '/settings', body),

  bills: () => request<{ bills: FinBill[] }>('GET', '/bills'),
  createBill: (body: BillInput) => request<{ bill: FinBill }>('POST', '/bills', body),
  updateBill: (id: string, body: Partial<BillInput>) => request<{ bill: FinBill }>('PATCH', `/bills/${id}`, body),
  deleteBill: (id: string) => request<{ ok: true }>('DELETE', `/bills/${id}`),
  updateBillMonth: (id: string, body: { amount?: number | null; paid?: boolean; skipped?: boolean }) =>
    request<{ ok: true }>('PATCH', `/bill-months/${id}`, body),
  setInvoicePaid: (month: string, paid: boolean) => request<{ ok: true }>('PATCH', `/invoices/${month}`, { paid }),
  setSalary: (month: string, forecast: number | null) =>
    request<{ ok: true }>('PUT', `/salaries/${month}`, { forecast }),

  entries: (opts: { month?: string; uncategorized?: boolean; beforeStart?: boolean }) => {
    const query = new URLSearchParams();
    if (opts.month) query.set('month', opts.month);
    if (opts.uncategorized) query.set('filter', 'sem-categoria');
    if (opts.beforeStart) query.set('antes', 'sim');
    return request<{ entries: FinEntry[] }>('GET', `/entries?${query}`);
  },
  updateEntry: (id: string, body: { categoryId?: string | null; billId?: string | null }) =>
    request<{ alsoChanged: number }>('PATCH', `/entries/${id}`, body),
  /** Anota à mão um gasto (ou ganho) que o banco ainda não mostrou. */
  createNote: (body: NoteInput) => request<{ note: { id: string } }>('POST', '/notes', body),
  deleteNote: (id: string) => request<{ ok: true }>('DELETE', `/entries/${id}`),

  report: (month?: string) => request<{ report: CategoryReport }>('GET', `/report${month ? `?month=${month}` : ''}`),

  createGoal: (body: GoalInput) => request<{ goal: { id: string } }>('POST', '/goals', body),
  updateGoal: (id: string, body: Partial<GoalInput>) => request<{ goal: { id: string } }>('PATCH', `/goals/${id}`, body),
  deleteGoal: (id: string) => request<{ ok: true }>('DELETE', `/goals/${id}`),
  goalMoves: (id: string) => request<{ moves: GoalMove[] }>('GET', `/goals/${id}/moves`),
  /** Valor positivo = guardou; negativo = retirou. */
  addGoalMove: (id: string, body: { amount: number; date?: string; note?: string }) =>
    request<{ move: GoalMove }>('POST', `/goals/${id}/moves`, body),
  deleteGoalMove: (id: string) => request<{ ok: true }>('DELETE', `/goal-moves/${id}`),

  categories: () => request<{ categories: FinCategory[] }>('GET', '/categories'),
  createCategory: (body: { name: string; kind: FinCategory['kind'] }) =>
    request<{ category: FinCategory }>('POST', '/categories', body),
  updateCategory: (id: string, body: { name?: string; archived?: boolean }) =>
    request<{ category: FinCategory }>('PATCH', `/categories/${id}`, body),
  rules: () => request<{ rules: FinRule[] }>('GET', '/rules'),
  deleteRule: (id: string) => request<{ ok: true }>('DELETE', `/rules/${id}`),

  preview: (file: BankFile) => request<{ preview: ImportPreview }>('POST', '/import/preview', file),
  importFile: (file: BankFile, invoiceMonth?: string | null) =>
    request<{ result: ImportResult }>('POST', '/import', { ...file, invoiceMonth: invoiceMonth ?? undefined }),
  imports: () => request<{ imports: ImportRecord[] }>('GET', '/imports'),
  undoImport: (id: string) => request<{ removed: number }>('DELETE', `/imports/${id}`),
};
