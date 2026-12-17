import type { Context } from 'hono';

type Status = 400 | 401 | 403 | 404 | 409 | 429 | 500 | 503;

/** Erro com resposta pronta para o site. A mensagem é mostrada para a pessoa, então é em português claro. */
export class HttpError extends Error {
  constructor(
    public status: Status,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const bad = (message: string) => new HttpError(400, 'requisicao_invalida', message);
export const notFound = (message: string) => new HttpError(404, 'nao_encontrado', message);
export const conflict = (message: string) => new HttpError(409, 'conflito', message);

export async function readJson(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw bad('O corpo da requisição precisa ser um objeto JSON.');
  }
  return body as Record<string, unknown>;
}
