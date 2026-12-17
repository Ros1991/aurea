import type Anthropic from '@anthropic-ai/sdk';
import { addDays, isValidDate, isValidTime, minutesOf } from '../../shared/agenda';
import type { ChatAction, Project, Task } from '../../shared/types';
import type { Db } from '../db';
import { HttpError } from '../http';
import { createProject, freeColor, listProjects } from '../projects';
import { createTask, deleteTask, getTask, listTasks, updateTask } from '../tasks';
import { describeTask } from './format';
import { deleteMemory, saveMemory } from './memories';

type Tool = Anthropic.Beta.Messages.BetaTool;

const TASK_FIELDS = {
  dia: { type: 'string', description: 'Dia da tarefa, no formato AAAA-MM-DD.' },
  titulo: { type: 'string', description: 'O que é para fazer, como ela escreveria.' },
  inicio: {
    type: ['string', 'null'],
    description: 'Horário de início, HH:MM em 24 horas. null para deixar sem horário.',
  },
  fim: { type: ['string', 'null'], description: 'Horário de término, HH:MM. Só vale junto com o início.' },
  turno: {
    type: ['string', 'null'],
    enum: ['manha', 'tarde', 'noite', null],
    description: 'Turno, só para tarefa sem horário. Com horário, o turno vem do relógio.',
  },
  projeto: {
    type: ['string', 'null'],
    description: 'Nome do projeto, exatamente como aparece na lista de projetos. null para deixar sem projeto.',
  },
  observacao: { type: 'string', description: 'Prazo, contexto ou de onde a tarefa veio. Texto vazio apaga.' },
  feito: { type: 'boolean', description: 'true quando ela já fez.' },
  ultimo_dia: {
    type: ['string', 'null'],
    description: 'Último dia (AAAA-MM-DD), só quando é um período de vários dias, como férias ou viagem.',
  },
} as const;

/**
 * As ferramentas da Áurea. Todas têm eager_input_streaming, que é o padrão recomendado para
 * requisições em streaming; em troca, a API não valida a entrada, então quem valida é este arquivo.
 */
export const TOOLS: Tool[] = [
  {
    name: 'ver_agenda',
    description:
      'Lista as tarefas de um dia ou de um intervalo de dias, com o id de cada uma. Use antes de afirmar, ' +
      'alterar ou reorganizar qualquer coisa fora de hoje e amanhã (esses dois dias já vêm no contexto), e ' +
      'sempre que precisar do estado atual depois de várias mudanças.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        de: { type: 'string', description: 'Primeiro dia, AAAA-MM-DD.' },
        ate: { type: 'string', description: 'Último dia, AAAA-MM-DD. Se faltar, vale só o dia "de".' },
        projeto: { type: 'string', description: 'Nome de um projeto, para ver só as tarefas dele.' },
        so_pendentes: { type: 'boolean', description: 'true para esconder as que já foram feitas.' },
      },
      required: ['de'],
    },
  },
  {
    name: 'criar_tarefas',
    description:
      'Cria uma ou várias tarefas de uma vez. Use quando ela pedir para anotar, marcar ou agendar algo, ' +
      'e também para registrar algo que ela fez e não estava na agenda (nesse caso com feito: true).',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        tarefas: {
          type: 'array',
          description: 'As tarefas a criar.',
          items: { type: 'object', properties: TASK_FIELDS, required: ['dia', 'titulo'] },
        },
      },
      required: ['tarefas'],
    },
  },
  {
    name: 'alterar_tarefas',
    description:
      'Altera uma ou várias tarefas que já existem: marcar como feita ou desfazer, mudar de dia ou de horário, ' +
      'trocar título, projeto ou observação. Mande só os campos que mudam; os outros ficam como estão. ' +
      'Se mudar só o início, a duração é mantida (o fim acompanha). ' +
      'Use os ids que vieram no contexto ou em ver_agenda.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        alteracoes: {
          type: 'array',
          description: 'Uma entrada por tarefa alterada.',
          items: {
            type: 'object',
            properties: { id: { type: 'string', description: 'O id da tarefa.' }, ...TASK_FIELDS },
            required: ['id'],
          },
        },
      },
      required: ['alteracoes'],
    },
  },
  {
    name: 'apagar_tarefas',
    description:
      'Apaga tarefas de vez. Use só quando ela pedir claramente para apagar, cancelar ou tirar da agenda. ' +
      'Para algo que ela fez, use alterar_tarefas com feito: true; para adiar, mude o dia.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Os ids das tarefas.' } },
      required: ['ids'],
    },
  },
  {
    name: 'criar_projeto',
    description:
      'Cria um projeto novo (a etiqueta colorida das tarefas). Use quando ela confirmar que quer um projeto ' +
      'para um cliente ou assunto que ainda não está na lista.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        nome: { type: 'string', description: 'Nome curto, como ela chama.' },
        grupo: {
          type: 'string',
          enum: ['trabalho', 'pessoal', 'tempo'],
          description: 'trabalho (clientes e profissional), pessoal (vida, saúde, social) ou tempo (pausas e margens).',
        },
        descricao: { type: 'string', description: 'Uma frase sobre o que entra neste projeto.' },
      },
      required: ['nome', 'grupo'],
    },
  },
  {
    name: 'guardar_lembranca',
    description:
      'Guarda uma regra, preferência ou fato que ela contou e que vale também para as próximas conversas ' +
      '(rotinas, horários que ela não abre mão, como ela gosta que a agenda seja montada). Escreva uma frase ' +
      'completa, que faça sentido sozinha. Não use para coisas que só valem hoje.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { texto: { type: 'string', description: 'A lembrança, em uma frase.' } },
      required: ['texto'],
    },
  },
  {
    name: 'esquecer_lembranca',
    description: 'Apaga uma lembrança que não vale mais, pelo id que aparece na lista de lembranças do contexto.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'O id da lembrança.' } },
      required: ['id'],
    },
  },
];

/** O que aparece na tela enquanto a ferramenta roda. */
export const TOOL_LABEL: Record<string, string> = {
  ver_agenda: 'Olhando a agenda',
  criar_tarefas: 'Anotando na agenda',
  alterar_tarefas: 'Atualizando a agenda',
  apagar_tarefas: 'Tirando da agenda',
  criar_projeto: 'Criando o projeto',
  guardar_lembranca: 'Guardando para não esquecer',
  esquecer_lembranca: 'Atualizando o que eu lembro',
};

export interface ToolContext {
  db: Db;
  userId: string;
}

export interface ToolOutcome {
  /** O que volta para o modelo. */
  content: string;
  isError: boolean;
  actions: ChatAction[];
  changed: { tasks: boolean; projects: boolean; memories: boolean };
}

const MAX_ITEMS = 60;
const MAX_RANGE_DAYS = 92;
const MAX_LISTED = 250;

const FIELD_MAP: Record<string, string> = {
  dia: 'date',
  ultimo_dia: 'endDate',
  inicio: 'startTime',
  fim: 'endTime',
  turno: 'shift',
  titulo: 'title',
  feito: 'done',
  observacao: 'note',
};

class ToolError extends Error {}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
}

function findProject(projects: Project[], name: unknown): Project {
  if (typeof name !== 'string' || !name.trim()) throw new ToolError('O campo "projeto" precisa ser o nome de um projeto.');
  const active = projects.filter((p) => !p.archived);
  const wanted = fold(name);
  const found = active.find((p) => fold(p.name) === wanted);
  if (!found) {
    const names = active.map((p) => p.name).join(', ') || 'nenhum';
    throw new ToolError(
      `Não existe projeto chamado "${name}". Projetos dela: ${names}. Use um deles, deixe sem projeto, ou crie com criar_projeto se ela quiser.`,
    );
  }
  return found;
}

/** Converte os campos que a Áurea usa para os campos internos da tarefa. */
function toBody(item: Record<string, unknown>, projects: Project[]): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === 'id') continue;
    if (key === 'projeto') {
      body.projectId = value === null || value === '' ? null : findProject(projects, value).id;
    } else if (key === 'observacao') {
      body.note = value === null ? '' : value;
    } else if (FIELD_MAP[key]) {
      body[FIELD_MAP[key]] = value;
    } else {
      throw new ToolError(`Campo desconhecido: "${key}". Campos aceitos: id, ${Object.keys(TASK_FIELDS).join(', ')}.`);
    }
  }
  return body;
}

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Ajusta o fim quando só o início foi enviado, do jeito que uma pessoa esperaria: "passa a terapia
 * para as 15h" mantém a duração, e tirar o horário de início tira também o de fim.
 */
async function followStart(ctx: ToolContext, id: string, body: Record<string, unknown>): Promise<void> {
  if (!('startTime' in body) || 'endTime' in body) return;
  if (body.startTime === null || body.startTime === '') {
    body.endTime = null;
    return;
  }
  if (!isValidTime(body.startTime)) return;
  const current = await getTask(ctx.db, ctx.userId, id);
  if (!current?.startTime || !current.endTime) return;
  const duration = minutesOf(current.endTime) - minutesOf(current.startTime);
  body.endTime = hhmm(Math.min(minutesOf(body.startTime) + duration, 23 * 60 + 59));
}

function reason(err: unknown): string {
  if (err instanceof ToolError || err instanceof HttpError) return err.message;
  throw err;
}

function itemsOf(input: unknown, key: string): Record<string, unknown>[] {
  if (!isRecord(input) || !Array.isArray(input[key])) {
    throw new ToolError(`A entrada precisa ter a lista "${key}".`);
  }
  const list = input[key] as unknown[];
  if (list.length === 0) throw new ToolError(`A lista "${key}" veio vazia.`);
  if (list.length > MAX_ITEMS) throw new ToolError(`No máximo ${MAX_ITEMS} itens por chamada. Divida em mais chamadas.`);
  if (!list.every(isRecord)) throw new ToolError(`Cada item de "${key}" precisa ser um objeto.`);
  return list as Record<string, unknown>[];
}

/** Tarefas pendentes com horário que se sobrepõem nos dias mexidos: a Áurea precisa saber para avisar. */
async function overlaps(ctx: ToolContext, dates: Set<string>): Promise<string[]> {
  const warnings: string[] = [];
  for (const date of [...dates].sort().slice(0, 10)) {
    const timed = (await listTasks(ctx.db, ctx.userId, date, date)).filter(
      (t) => t.date === date && !t.endDate && !t.done && t.startTime && t.endTime,
    );
    for (let i = 0; i < timed.length && warnings.length < 6; i++) {
      for (let j = i + 1; j < timed.length && warnings.length < 6; j++) {
        const a = timed[i];
        const b = timed[j];
        if (a.startTime! < b.endTime! && b.startTime! < a.endTime!) {
          warnings.push(
            `Em ${date}, "${a.title}" (${a.startTime}–${a.endTime}) e "${b.title}" (${b.startTime}–${b.endTime}) estão no mesmo horário.`,
          );
        }
      }
    }
  }
  return warnings;
}

function kindOfChange(before: Task, after: Task): ChatAction['kind'] {
  if (!before.done && after.done) return 'feita';
  if (before.done && !after.done) return 'reaberta';
  if (before.date !== after.date) return 'movida';
  return 'alterada';
}

const NOTHING = { tasks: false, projects: false, memories: false };

async function verAgenda(ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  if (!isRecord(input)) throw new ToolError('Entrada inválida.');
  const from = input.de;
  const to = input.ate ?? input.de;
  if (!isValidDate(from) || !isValidDate(to)) throw new ToolError('Use datas no formato AAAA-MM-DD em "de" e "ate".');
  if (to < from) throw new ToolError('"ate" não pode vir antes de "de".');
  if (to > addDays(from, MAX_RANGE_DAYS)) throw new ToolError(`Peça no máximo ${MAX_RANGE_DAYS} dias por vez.`);

  const projects = await listProjects(ctx.db, ctx.userId);
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  let tasks = await listTasks(ctx.db, ctx.userId, from, to);
  if (input.projeto !== undefined && input.projeto !== null && input.projeto !== '') {
    const project = findProject(projects, input.projeto);
    tasks = tasks.filter((t) => t.projectId === project.id);
  }
  if (input.so_pendentes === true) tasks = tasks.filter((t) => !t.done);

  const listed = tasks.slice(0, MAX_LISTED).map((t) => describeTask(t, projectName));
  const result: Record<string, unknown> = { tarefas: listed };
  if (tasks.length > MAX_LISTED) {
    result.aviso = `Há ${tasks.length} tarefas no intervalo; mostrei as primeiras ${MAX_LISTED}. Peça um intervalo menor para ver o resto.`;
  }
  if (tasks.length === 0) result.aviso = 'Nenhuma tarefa nesse intervalo.';
  return { content: JSON.stringify(result), isError: false, actions: [], changed: NOTHING };
}

async function criarTarefas(ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  const items = itemsOf(input, 'tarefas');
  const projects = await listProjects(ctx.db, ctx.userId);
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const created: Task[] = [];
  const errors: { item: number; motivo: string }[] = [];
  for (const [i, item] of items.entries()) {
    try {
      created.push(await createTask(ctx.db, ctx.userId, toBody(item, projects)));
    } catch (err) {
      errors.push({ item: i + 1, motivo: reason(err) });
    }
  }
  const result: Record<string, unknown> = { criadas: created.map((t) => describeTask(t, projectName)) };
  if (errors.length) result.nao_criadas = errors;
  const warnings = await overlaps(ctx, new Set(created.map((t) => t.date)));
  if (warnings.length) result.avisos = warnings;
  return {
    content: JSON.stringify(result),
    isError: created.length === 0,
    actions: created.map((t) => ({ kind: t.done ? 'feita' : 'criada', title: t.title, date: t.date, id: t.id })),
    changed: { ...NOTHING, tasks: created.length > 0 },
  };
}

async function alterarTarefas(ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  const items = itemsOf(input, 'alteracoes');
  const projects = await listProjects(ctx.db, ctx.userId);
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const changed: Task[] = [];
  const actions: ChatAction[] = [];
  const errors: { id: unknown; motivo: string }[] = [];
  for (const item of items) {
    try {
      if (typeof item.id !== 'string' || !item.id) throw new ToolError('Faltou o id da tarefa.');
      const body = toBody(item, projects);
      if (Object.keys(body).length === 0) throw new ToolError('Nenhum campo para alterar.');
      await followStart(ctx, item.id, body);
      const { task, before } = await updateTask(ctx.db, ctx.userId, item.id, body);
      changed.push(task);
      actions.push({ kind: kindOfChange(before, task), title: task.title, date: task.date, id: task.id });
    } catch (err) {
      errors.push({ id: item.id ?? null, motivo: reason(err) });
    }
  }
  const result: Record<string, unknown> = { alteradas: changed.map((t) => describeTask(t, projectName)) };
  if (errors.length) result.nao_alteradas = errors;
  const warnings = await overlaps(ctx, new Set(changed.map((t) => t.date)));
  if (warnings.length) result.avisos = warnings;
  return {
    content: JSON.stringify(result),
    isError: changed.length === 0,
    actions,
    changed: { ...NOTHING, tasks: changed.length > 0 },
  };
}

async function apagarTarefas(ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  if (!isRecord(input) || !Array.isArray(input.ids) || input.ids.length === 0) {
    throw new ToolError('A entrada precisa ter a lista "ids".');
  }
  if (input.ids.length > MAX_ITEMS) throw new ToolError(`No máximo ${MAX_ITEMS} ids por chamada.`);
  const deleted: Task[] = [];
  const errors: { id: unknown; motivo: string }[] = [];
  for (const id of input.ids as unknown[]) {
    try {
      if (typeof id !== 'string' || !id) throw new ToolError('Id inválido.');
      deleted.push(await deleteTask(ctx.db, ctx.userId, id));
    } catch (err) {
      errors.push({ id, motivo: reason(err) });
    }
  }
  const result: Record<string, unknown> = { apagadas: deleted.map((t) => ({ id: t.id, dia: t.date, titulo: t.title })) };
  if (errors.length) result.nao_apagadas = errors;
  return {
    content: JSON.stringify(result),
    isError: deleted.length === 0,
    actions: deleted.map((t) => ({ kind: 'apagada', title: t.title, date: t.date, id: t.id })),
    changed: { ...NOTHING, tasks: deleted.length > 0 },
  };
}

async function criarProjeto(ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  if (!isRecord(input)) throw new ToolError('Entrada inválida.');
  const projects = await listProjects(ctx.db, ctx.userId);
  const project = await createProject(ctx.db, ctx.userId, {
    name: input.nome,
    group: input.grupo,
    description: input.descricao ?? '',
    color: freeColor(projects),
    // Pausas e margens não geram notificação, como nos projetos de tempo que já vêm prontos.
    notify: input.grupo !== 'tempo',
  });
  return {
    content: JSON.stringify({ criado: { nome: project.name, grupo: project.group } }),
    isError: false,
    actions: [{ kind: 'projeto', title: project.name }],
    changed: { ...NOTHING, projects: true },
  };
}

async function guardarLembranca(ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  if (!isRecord(input)) throw new ToolError('Entrada inválida.');
  const memory = await saveMemory(ctx.db, ctx.userId, input.texto);
  return {
    content: JSON.stringify({ guardada: { id: memory.id, texto: memory.content } }),
    isError: false,
    actions: [{ kind: 'lembranca', title: memory.content }],
    changed: { ...NOTHING, memories: true },
  };
}

async function esquecerLembranca(ctx: ToolContext, input: unknown): Promise<ToolOutcome> {
  if (!isRecord(input)) throw new ToolError('Entrada inválida.');
  const memory = await deleteMemory(ctx.db, ctx.userId, input.id);
  return {
    content: JSON.stringify({ esquecida: { id: memory.id, texto: memory.content } }),
    isError: false,
    actions: [{ kind: 'esquecida', title: memory.content }],
    changed: { ...NOTHING, memories: true },
  };
}

const HANDLERS: Record<string, (ctx: ToolContext, input: unknown) => Promise<ToolOutcome>> = {
  ver_agenda: verAgenda,
  criar_tarefas: criarTarefas,
  alterar_tarefas: alterarTarefas,
  apagar_tarefas: apagarTarefas,
  criar_projeto: criarProjeto,
  guardar_lembranca: guardarLembranca,
  esquecer_lembranca: esquecerLembranca,
};

/**
 * Executa uma ferramenta pedida pela Áurea. Erros de uso (campo errado, id que não existe) voltam
 * para ela como texto, para que corrija e tente de novo; só falhas do servidor sobem como exceção.
 */
export async function runTool(ctx: ToolContext, name: string, input: unknown): Promise<ToolOutcome> {
  const handler = HANDLERS[name];
  if (!handler) {
    return { content: `Ferramenta desconhecida: ${name}.`, isError: true, actions: [], changed: NOTHING };
  }
  try {
    return await handler(ctx, input);
  } catch (err) {
    return { content: reason(err), isError: true, actions: [], changed: NOTHING };
  }
}
