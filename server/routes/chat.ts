import { Hono } from 'hono';
import type { ChatEvent, ChatState } from '../../shared/types';
import type { AppEnv } from '../auth';
import {
  chatOffReason,
  clearMessages,
  createAura,
  listMessages,
  MAX_MESSAGE_LENGTH,
  messagesToday,
  runTurn,
} from '../aura/chat';
import { deleteMemory, listMemories } from '../aura/memories';
import { config } from '../config';
import type { Db } from '../db';
import { bad, HttpError, readJson } from '../http';

/** Quantas mensagens a tela carrega ao abrir a conversa. */
const SHOWN_MESSAGES = 120;

export function chatRoutes(db: Db) {
  const r = new Hono<AppEnv>();
  const aura = createAura();
  // Uma resposta por vez para cada pessoa: evita mensagem duplicada por toque duplo ou conexão instável.
  const busy = new Set<string>();

  r.get('/', async (c) => {
    const state: ChatState = {
      enabled: aura !== null,
      reason: chatOffReason(),
      messages: await listMessages(db, c.var.user.id, SHOWN_MESSAGES),
    };
    return c.json(state);
  });

  r.post('/messages', async (c) => {
    const user = c.var.user;
    if (!aura) {
      throw new HttpError(503, 'conversa_desligada', 'A conversa com a Áurea está desligada neste momento.');
    }
    const body = await readJson(c);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) throw bad('Escreva uma mensagem.');
    if (text.length > MAX_MESSAGE_LENGTH) {
      throw bad(`A mensagem pode ter no máximo ${MAX_MESSAGE_LENGTH} caracteres. Mande em partes.`);
    }
    if (busy.has(user.id)) {
      throw new HttpError(409, 'ocupada', 'Ainda estou respondendo a mensagem anterior. Só um instante.');
    }
    if ((await messagesToday(db, user.id)) >= config.chatDailyLimit) {
      throw new HttpError(
        429,
        'limite_diario',
        'Chegamos ao limite de mensagens de hoje. Amanhã a gente continua; a agenda segue funcionando normalmente.',
      );
    }
    busy.add(user.id);

    // A resposta sai aos poucos, no formato de eventos (SSE): uma linha "data:" por evento.
    const encoder = new TextEncoder();
    let open = true;
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        controller = ctrl;
      },
      cancel() {
        open = false;
      },
    });
    const write = (chunk: string) => {
      if (!open) return;
      try {
        controller.enqueue(encoder.encode(chunk));
      } catch {
        open = false;
      }
    };
    const emit = (event: ChatEvent) => write(`data: ${JSON.stringify(event)}\n\n`);
    // Enquanto a Áurea pensa nada trafega; o comentário periódico impede que a conexão seja derrubada por ociosidade.
    const heartbeat = setInterval(() => write(': aguarde\n\n'), 15_000);

    // A resposta segue até o fim mesmo que a pessoa feche o app no meio: as mudanças na agenda
    // não ficam pela metade e a mensagem aparece quando ela abrir a conversa de novo.
    void runTurn(aura, db, user, text, emit)
      .catch((err) => {
        console.error('[aura] falha fora do previsto:', err);
        emit({ t: 'erro', message: 'Tive um problema para responder agora. Tenta de novo?' });
      })
      .finally(() => {
        clearInterval(heartbeat);
        busy.delete(user.id);
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {
            // A conexão já tinha sido encerrada pelo outro lado.
          }
        }
      });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  r.delete('/messages', async (c) => {
    if (busy.has(c.var.user.id)) {
      throw new HttpError(409, 'ocupada', 'Espere a resposta terminar para apagar a conversa.');
    }
    await clearMessages(db, c.var.user.id);
    return c.json({ ok: true });
  });

  r.get('/memories', async (c) => c.json({ memories: await listMemories(db, c.var.user.id) }));

  r.delete('/memories/:id', async (c) => {
    await deleteMemory(db, c.var.user.id, c.req.param('id'));
    return c.json({ ok: true });
  });

  return r;
}
