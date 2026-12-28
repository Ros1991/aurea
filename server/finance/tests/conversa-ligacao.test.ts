import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type Anthropic from '@anthropic-ai/sdk';
import type { ChatEvent } from '../../../shared/types';
import { runTurn, type Aura } from '../../aura/chat';
import type { UserRow } from '../../auth';
import type { Db } from '../../db';
import { listEntries } from '../entries';
import { ensureSetup, setSalaryForecast, updateSettings } from '../store';
import { addUser, testDb } from './helpers';

// A ligação das finanças com a conversa de verdade (o laço de server/aura/chat.ts), com um modelo
// de mentira no lugar da Anthropic: ele devolve respostas combinadas e guarda o que recebeu.

interface Scripted {
  stop_reason: 'tool_use' | 'end_turn';
  content: ({ type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown })[];
}

interface Sent {
  system: { text: string }[];
  tools: { name: string }[];
  messages: { role: string; content: unknown }[];
}

function fakeAura(script: Scripted[]): { aura: Aura; sent: Sent[] } {
  const sent: Sent[] = [];
  let step = 0;
  const client = {
    beta: {
      messages: {
        stream(params: unknown) {
          // A lista de mensagens muda depois do pedido: guarda uma cópia de como estava.
          sent.push(JSON.parse(JSON.stringify(params)) as Sent);
          const answer = script[step++];
          assert.ok(answer, 'o modelo de mentira foi chamado mais vezes do que o combinado');
          let onText: ((delta: string) => void) | undefined;
          return {
            on(event: string, listener: (delta: string) => void) {
              if (event === 'text') onText = listener;
              return this;
            },
            async finalMessage() {
              for (const block of answer.content) if (block.type === 'text') onText?.(block.text);
              return { ...answer, model: 'modelo-de-teste', usage: { input_tokens: 10, output_tokens: 5 } };
            },
          };
        },
      },
    },
  };
  return { aura: { client: client as unknown as Anthropic, model: 'modelo-de-teste', effort: 'low' }, sent };
}

describe('finanças ligadas à conversa', () => {
  let db: Db;
  const now = new Date('2027-02-12T15:00:00Z');
  const person = (id: string, email: string): UserRow => ({
    id,
    email,
    name: 'Pessoa de Teste',
    picture: null,
    timezone: 'America/Sao_Paulo',
    notify_lead_min: 10,
    morning_enabled: false,
    morning_time: '07:00',
  });

  /** Uma mensagem dela, com o console calado (a conversa avisa o consumo a cada resposta). */
  async function turn(aura: Aura, user: UserRow, text: string): Promise<ChatEvent[]> {
    const events: ChatEvent[] = [];
    const log = console.log;
    console.log = () => undefined;
    try {
      await runTurn(aura, db, user, text, (event) => events.push(event), now);
    } finally {
      console.log = log;
    }
    return events;
  }

  before(async () => {
    db = await testDb();
  });
  after(() => db.close());

  test('quem usa Finanças: a Áurea recebe as ferramentas, anota a compra e avisa a tela', async () => {
    const id = await addUser(db, 'usa@exemplo.test');
    await ensureSetup(db, id, '2027-02-12');
    await updateSettings(db, id, { startDate: '2027-01-01', openingBalance: 300000, setupDone: true }, '2027-02-12');
    await setSalaryForecast(db, id, '2027-02', 950000);
    const user = person(id, 'usa@exemplo.test');

    const { aura, sent } = fakeAura([
      {
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'uso_1', name: 'anotar_gasto', input: { descricao: 'Tênis', valor: 300, parcelas: 3 } },
        ],
      },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Anotei o tênis em 3 vezes.' }] },
    ]);
    const events = await turn(aura, user, 'comprei um tênis de 300 em 3x');

    // O pedido ao modelo: ferramentas da agenda e das finanças, o guia, e o contexto sem número nenhum.
    const names = sent[0].tools.map((t) => t.name);
    for (const name of ['criar_tarefas', 'ver_financas', 'anotar_gasto', 'simular_compra', 'guardar_na_meta']) {
      assert.ok(names.includes(name), `faltou a ferramenta ${name}`);
    }
    assert.equal(new Set(names).size, names.length, 'ferramenta com nome repetido');
    assert.equal(sent[0].system.length, 3);
    const context = sent[0].system[2].text;
    assert.match(context, /<financas>/);
    assert.doesNotMatch(context.split('<financas>')[1], /R\$|9\.?500|3\.?000/);

    // A ferramenta rodou e a resposta dela voltou para o modelo.
    const result = (sent[1].messages.at(-1)!.content as { type: string; tool_use_id: string; content: string; is_error?: boolean }[])[0];
    assert.equal(result.type, 'tool_result');
    assert.equal(result.tool_use_id, 'uso_1');
    assert.notEqual(result.is_error, true);
    assert.match(result.content, /"parcelas":3/);

    const entries = await listEntries(db, id, { month: '2027-02' });
    assert.deepEqual(
      entries.map((e) => [e.description, e.amount, e.manual, e.parcel]),
      [['Tênis', -10000, true, 1]],
    );

    // A tela fica sabendo: aviso durante a resposta e no fim.
    const changed = events.find((e) => e.t === 'mudou');
    assert.ok(changed && changed.t === 'mudou');
    assert.equal(changed.changed.finance, true);
    assert.deepEqual(changed.actions.map((a) => a.kind), ['financas']);
    const end = events.at(-1)!;
    assert.ok(end.t === 'fim');
    assert.equal(end.changed.finance, true);
    assert.equal(end.changed.tasks, false);
    assert.equal(end.message.content, 'Anotei o tênis em 3 vezes.');
    assert.deepEqual(end.message.actions.map((a) => a.kind), ['financas']);
  });

  test('se o modelo só chamar a ferramenta e não disser nada, a resposta fala das finanças', async () => {
    const id = await addUser(db, 'calada@exemplo.test');
    await ensureSetup(db, id, '2027-02-12');
    await updateSettings(db, id, { startDate: '2027-01-01', setupDone: true }, '2027-02-12');
    const { aura } = fakeAura([
      {
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 'uso_1', name: 'anotar_gasto', input: { descricao: 'Padaria', valor: 18.5, forma: 'conta' } }],
      },
      { stop_reason: 'end_turn', content: [] },
    ]);
    const events = await turn(aura, person(id, 'calada@exemplo.test'), 'gastei 18,50 na padaria no débito');
    const end = events.at(-1)!;
    assert.ok(end.t === 'fim');
    assert.equal(end.message.content, 'Pronto, já atualizei as suas finanças.');
  });

  test('quem não começou Finanças: só as ferramentas da agenda, e uma dica sem números', async () => {
    const id = await addUser(db, 'naousa@exemplo.test');
    const { aura, sent } = fakeAura([{ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Oi!' }] }]);
    const events = await turn(aura, person(id, 'naousa@exemplo.test'), 'oi');

    const names = sent[0].tools.map((t) => t.name);
    assert.ok(names.includes('criar_tarefas'));
    assert.ok(!names.includes('ver_financas'));
    assert.ok(!names.includes('anotar_gasto'));
    assert.equal(sent[0].system.length, 2);
    assert.match(sent[0].system[1].text, /ainda não começou a usar/);
    const end = events.at(-1)!;
    assert.ok(end.t === 'fim');
    assert.equal(end.changed.finance ?? false, false);
    // Abrir a conversa não cria nada de finanças para quem nunca abriu a seção.
    const rows = await db.query<{ n: string }>('SELECT count(*)::text AS n FROM fin_settings WHERE user_id = $1', [id]);
    assert.equal(rows[0].n, '0');
  });
});
