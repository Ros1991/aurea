import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type { ChatAction, ChatChanged, ChatEvent, ChatMessage, ChatOffReason } from '../../shared/types';
import type { UserRow } from '../auth';
import { config, type Effort } from '../config';
import type { Db } from '../db';
import { financeChat } from '../finance/aura';
import { buildContext, PERSONA } from './prompt';
import { runTool, TOOL_LABEL, TOOLS } from './tools';

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlock;
type ToolResultParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;
type FinalMessage = Anthropic.Beta.Messages.BetaMessage;

/** Quantas mensagens anteriores acompanham cada pergunta. Mais que isso encarece sem ajudar. */
const HISTORY_MESSAGES = 30;
/** Teto de idas e voltas com ferramentas numa mesma resposta, para nada ficar girando sem fim. */
const MAX_STEPS = 12;
const MAX_TOKENS = 16000;
const MAX_STORED_ACTIONS = 60;
export const MAX_MESSAGE_LENGTH = 4000;

export interface Aura {
  client: Anthropic;
  model: string;
  effort: Effort;
}

/**
 * A conversa só liga com a chave da API. Em produção exige também a lista de e-mails: sem ela
 * qualquer conta Google entra no site, e cada mensagem de um desconhecido sairia da conta de quem paga a IA.
 */
export function chatOffReason(): ChatOffReason | null {
  if (!config.anthropicApiKey) return 'sem_chave';
  return null;
}

export function createAura(): Aura | null {
  if (chatOffReason() !== null) return null;
  // O cliente lê ANTHROPIC_API_KEY do ambiente.
  return { client: new Anthropic(), model: config.auraModel, effort: config.auraEffort };
}

interface MessageRow {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actions: string;
  created_at: Date | string;
}

function toMessage(r: MessageRow): ChatMessage {
  let actions: ChatAction[] = [];
  try {
    const parsed: unknown = JSON.parse(r.actions);
    if (Array.isArray(parsed)) actions = parsed as ChatAction[];
  } catch {
    // Coluna corrompida não impede de mostrar a conversa.
  }
  return { id: r.id, role: r.role, content: r.content, actions, createdAt: new Date(r.created_at).toISOString() };
}

const MESSAGE_COLS = 'id, role, content, actions, created_at';

/** As últimas mensagens, da mais antiga para a mais nova. */
export async function listMessages(db: Db, userId: string, limit: number): Promise<ChatMessage[]> {
  const rows = await db.query<MessageRow>(
    `SELECT ${MESSAGE_COLS} FROM chat_messages WHERE user_id = $1 ORDER BY seq DESC LIMIT $2`,
    [userId, limit],
  );
  return rows.reverse().map(toMessage);
}

export async function clearMessages(db: Db, userId: string): Promise<void> {
  await db.query('DELETE FROM chat_messages WHERE user_id = $1', [userId]);
}

/**
 * Mensagens que a pessoa mandou nas últimas 24 horas. Conta toda mensagem que chegou ao modelo,
 * inclusive as que deram erro ou cuja conversa foi apagada depois: o limite existe por causa do custo.
 */
export async function messagesToday(db: Db, userId: string): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM chat_usage
      WHERE user_id = $1 AND created_at > now() - interval '24 hours'`,
    [userId],
  );
  return rows[0].n;
}

async function countMessage(db: Db, userId: string): Promise<void> {
  await db.query('INSERT INTO chat_usage (user_id) VALUES ($1)', [userId]);
  // Só as últimas 24 horas interessam; o resto sai para a tabela não crescer.
  await db.query(`DELETE FROM chat_usage WHERE user_id = $1 AND created_at < now() - interval '2 days'`, [userId]);
}

interface Usage {
  model: string;
  input: number;
  output: number;
}

async function insertMessage(
  db: Db,
  userId: string,
  role: 'user' | 'assistant',
  content: string,
  actions: ChatAction[],
  usage?: Usage,
): Promise<ChatMessage> {
  const rows = await db.query<MessageRow>(
    `INSERT INTO chat_messages (id, user_id, role, content, actions, model, input_tokens, output_tokens)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${MESSAGE_COLS}`,
    [
      randomUUID(),
      userId,
      role,
      content,
      JSON.stringify(actions.slice(0, MAX_STORED_ACTIONS)),
      usage?.model ?? null,
      usage?.input ?? null,
      usage?.output ?? null,
    ],
  );
  return toMessage(rows[0]);
}

/**
 * O histórico que vai para o modelo: só o texto das mensagens anteriores, em turnos alternados.
 * Os blocos de raciocínio e de ferramentas de respostas passadas não são reenviados; eles só
 * valem dentro da resposta que os produziu, e o estado atual da agenda vai no contexto.
 */
function toHistory(messages: ChatMessage[]): MessageParam[] {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of messages) {
    if (!m.content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else out.push({ role: m.role, content: m.content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

/** Erro com uma frase pronta para a pessoa, no tom da Áurea. */
class TurnError extends Error {
  constructor(public friendly: string) {
    super(friendly);
  }
}

function friendlyError(err: unknown): string {
  if (err instanceof TurnError) return err.friendly;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return 'Não consegui responder: a chave da IA não foi aceita. Avise quem cuida do app.';
  }
  if (err instanceof Anthropic.RateLimitError) {
    return 'Recebi mensagens demais em pouco tempo. Me chama de novo daqui a um minutinho?';
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return 'Não consegui me conectar agora. Tenta de novo em instantes?';
  }
  if (err instanceof Anthropic.APIError && typeof err.status === 'number' && err.status >= 500) {
    return 'Estou sobrecarregada neste momento. Tenta de novo daqui a pouquinho?';
  }
  return 'Tive um problema para responder agora. Tenta de novo?';
}

function logError(err: unknown): void {
  if (err instanceof TurnError) return;
  if (err instanceof Anthropic.APIError) {
    // Status e mensagem da API não trazem a chave nem o conteúdo da conversa.
    console.error(`[aura] erro da API (${err.status ?? 'sem status'}): ${err.message}`);
  } else {
    console.error('[aura] erro inesperado:', err);
  }
}

type Emit = (event: ChatEvent) => void;

/**
 * Uma mensagem da pessoa e a resposta completa da Áurea, incluindo as idas e voltas com as
 * ferramentas. Nunca lança: o que acontecer chega pelo emit como "fim" ou "erro".
 */
export async function runTurn(aura: Aura, db: Db, user: UserRow, text: string, emit: Emit, now = new Date()): Promise<void> {
  const history = toHistory(await listMessages(db, user.id, HISTORY_MESSAGES));
  await countMessage(db, user.id);
  const userMessage = await insertMessage(db, user.id, 'user', text, []);

  const actions: ChatAction[] = [];
  const changed: ChatChanged = { tasks: false, projects: false, memories: false };
  const usage: Usage = { model: aura.model, input: 0, output: 0 };
  let reply = '';
  let calls = 0;

  const finish = async (content: string) => {
    const message = await insertMessage(db, user.id, 'assistant', content, actions, usage);
    emit({ t: 'fim', userMessage, message, changed });
  };

  try {
    const context = await buildContext(db, user, now);
    // Finanças: para quem usa o módulo, a Áurea ganha as ferramentas dele. Os números só chegam por elas.
    const fin = await financeChat(db, user, now);
    const messages: MessageParam[] = [...history];
    const last = messages[messages.length - 1];
    // Uma mensagem dela que tenha ficado sem resposta se junta com a nova, para os turnos alternarem.
    if (last && last.role === 'user') last.content = `${last.content as string}\n\n${text}`;
    else messages.push({ role: 'user', content: text });

    let retries = 0;
    for (let step = 0; step < MAX_STEPS; step++) {
      let stepText = '';
      const stream = aura.client.beta.messages.stream({
        model: aura.model,
        max_tokens: MAX_TOKENS,
        // O raciocínio fica no modo adaptativo, que é o padrão destes modelos; o esforço regula o quanto.
        output_config: { effort: aura.effort },
        system: [
          { type: 'text', text: PERSONA, cache_control: { type: 'ephemeral' } },
          ...(fin?.guide ? [{ type: 'text' as const, text: fin.guide, cache_control: { type: 'ephemeral' as const } }] : []),
          { type: 'text', text: fin ? `${context}\n\n${fin.context}` : context },
        ],
        tools: fin?.tools.length ? [...TOOLS, ...fin.tools] : TOOLS,
        messages,
        // Se um filtro de segurança recusar por engano, a API tenta de novo num modelo substituto.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      stream.on('text', (delta) => {
        // Texto de etapas diferentes (antes e depois de usar uma ferramenta) vira parágrafos separados.
        if (!stepText && reply) emit({ t: 'texto', d: '\n\n' });
        stepText += delta;
        emit({ t: 'texto', d: delta });
      });

      let message: FinalMessage;
      try {
        message = await stream.finalMessage();
        calls++;
        retries = 0;
      } catch (err) {
        // Respostas de erro da API sobem. Conexão que caiu no meio e entrada de ferramenta ilegível
        // merecem uma nova tentativa da mesma etapa, descartando o texto parcial. Como nenhuma
        // ferramenta desta etapa rodou ainda, repetir não duplica nada na agenda.
        const retryable = !(err instanceof Anthropic.APIError) || err instanceof Anthropic.APIConnectionError;
        if (!retryable || retries++ >= 1) throw err;
        if (stepText) emit({ t: 'recomecar', texto: reply });
        step--;
        continue;
      }

      usage.model = message.model;
      usage.input +=
        message.usage.input_tokens +
        (message.usage.cache_read_input_tokens ?? 0) +
        (message.usage.cache_creation_input_tokens ?? 0);
      usage.output += message.usage.output_tokens;

      if (message.stop_reason === 'refusal') {
        // Uma recusa pode cortar um pedido de ferramenta no meio: nada desta etapa é executado.
        if (stepText) emit({ t: 'recomecar', texto: reply });
        throw new TurnError('Sobre isso eu não consigo conversar por aqui. Posso te ajudar com a agenda ou com outra coisa?');
      }

      const toolUses = message.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
      if (message.stop_reason === 'max_tokens' && toolUses.length > 0) {
        throw new TurnError('Esse pedido ficou grande demais para eu fazer de uma vez. Me manda em partes menores?');
      }

      reply = reply && stepText ? `${reply}\n\n${stepText}` : reply + stepText;
      if (message.stop_reason !== 'tool_use' || toolUses.length === 0) break;

      // O conteúdo volta para a API exatamente como veio, com os blocos de raciocínio.
      messages.push({ role: 'assistant', content: message.content });
      const results: ToolResultParam[] = [];
      for (const use of toolUses) {
        emit({ t: 'acao', rotulo: TOOL_LABEL[use.name] ?? fin?.labels[use.name] ?? 'Trabalhando' });
        const outcome: { content: string; isError: boolean; actions: ChatAction[]; changed: ChatChanged } =
          fin?.handles(use.name)
            ? await fin.run(use.name, use.input)
            : await runTool({ db, userId: user.id }, use.name, use.input);
        actions.push(...outcome.actions);
        changed.tasks ||= outcome.changed.tasks;
        changed.projects ||= outcome.changed.projects;
        changed.memories ||= outcome.changed.memories;
        if (outcome.changed.finance) changed.finance = true;
        // A agenda aberta ao lado da conversa se atualiza a cada mudança, sem esperar o fim da resposta.
        if (outcome.actions.length > 0) emit({ t: 'mudou', actions: outcome.actions, changed: outcome.changed });
        results.push({
          type: 'tool_result',
          tool_use_id: use.id,
          content: outcome.content,
          ...(outcome.isError ? { is_error: true } : {}),
        });
      }
      messages.push({ role: 'user', content: results });
    }

    const content =
      reply.trim() ||
      (actions.length
        ? actions.every((a) => a.kind === 'financas')
          ? 'Pronto, já atualizei as suas finanças.'
          : 'Pronto, já atualizei sua agenda.'
        : 'Fiquei sem palavras agora. Pode me dizer de novo?');
    if (!reply.trim()) emit({ t: 'recomecar', texto: content });
    await finish(content);
    console.log(
      `[aura] resposta com ${calls} chamada(s) ao modelo ${usage.model}: ${usage.input} tokens de entrada, ${usage.output} de saída, ${actions.length} alteração(ões)`,
    );
  } catch (err) {
    logError(err);
    const friendly = friendlyError(err);
    try {
      if (actions.length > 0) {
        // Parte das mudanças já foi gravada: a conversa precisa registrar isso.
        const partial = [reply.trim(), `${friendly} Parte do que você pediu eu já tinha feito; dá uma olhada na agenda.`]
          .filter(Boolean)
          .join('\n\n');
        emit({ t: 'recomecar', texto: partial });
        await finish(partial);
      } else {
        // Nada mudou: a mensagem dela sai do histórico para a nova tentativa começar limpa.
        await db.query('DELETE FROM chat_messages WHERE id = $1 AND user_id = $2', [userMessage.id, user.id]);
        emit({ t: 'erro', message: friendly });
      }
    } catch (inner) {
      console.error('[aura] falha ao registrar o erro da conversa:', inner);
      emit({ t: 'erro', message: friendly });
    }
  }
}
