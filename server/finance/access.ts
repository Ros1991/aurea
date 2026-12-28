import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../auth';
import '../env';

/**
 * Quem pode usar o módulo financeiro. Sem a variável FINANCE_EMAILS, todas as contas podem.
 * Com ela preenchida (e-mails separados por vírgula), só as contas da lista: para as outras o
 * módulo não existe, nem na tela nem na API. Os e-mails ficam fora do código, no ambiente.
 */
function allowedEmails(): string[] {
  return (process.env.FINANCE_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function financeAllowed(email: string): boolean {
  const list = allowedEmails();
  return list.length === 0 || list.includes(email.toLowerCase());
}

/** Conta sem acesso recebe a mesma resposta de uma rota que não existe. */
export const requireFinance = createMiddleware<AppEnv>(async (c, next) => {
  if (!financeAllowed(c.var.user.email)) {
    return c.json({ error: 'nao_encontrado', message: 'Rota não encontrada.' }, 404);
  }
  await next();
});
