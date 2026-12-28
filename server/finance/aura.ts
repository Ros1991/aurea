import type Anthropic from '@anthropic-ai/sdk';
import { isValidDate } from '../../shared/agenda';
import {
  addMonths,
  dayMonth,
  isValidMonth,
  monthOf,
  type FinCategory,
  type FinEntry,
  type FinSettings,
  type FinSummary,
  type Month,
} from '../../shared/finance';
import type { ChatAction, ChatChanged } from '../../shared/types';
import type { Db } from '../db';
import { HttpError } from '../http';
import { isValidTimeZone, localParts } from '../time';
import { financeAllowed } from './access';
import { createBill, updateBill, updateBillMonth } from './bills';
import { createCalc, type CalcEntry, type CalcInstallment, type FinanceData } from './calc';
import { listEntries, updateEntry } from './entries';
import { addGoalMove, createGoal, updateGoal } from './goals';
import { createNote, deleteNote, invoiceOfCharge } from './notes';
import { afterChange, buildSummary } from './routes';
import { getSettings, listBills, listCategories, loadData, setSalaryForecast } from './store';

// As finanças na conversa com a Áurea. Os números nunca vão no contexto de toda mensagem: a Áurea
// só os recebe quando chama uma destas ferramentas, isto é, quando a conversa é sobre dinheiro.
// Este arquivo é o único ponto de contato com a conversa; o resto dela não conhece o módulo.

type Tool = Anthropic.Beta.Messages.BetaTool;

export interface FinanceOutcome {
  /** O que volta para o modelo. */
  content: string;
  isError: boolean;
  actions: ChatAction[];
  changed: ChatChanged;
}

export interface FinanceChat {
  /** Explicação fixa de como as finanças funcionam; vazia quando as ferramentas não estão ligadas. */
  guide: string;
  /** Uma ou duas linhas para o retrato do momento. Não leva número nenhum. */
  context: string;
  tools: Tool[];
  labels: Record<string, string>;
  handles: (name: string) => boolean;
  run: (name: string, input: unknown) => Promise<FinanceOutcome>;
}

const GUIDE = `# Finanças

Além da agenda, você também enxerga e ajuda a cuidar do controle financeiro dela, a parte "Finanças" do app. O que foi dito antes sobre só alcançar a agenda não vale para dinheiro: para isso existem as ferramentas de finanças.

Os números não vêm no contexto. Busque com a ferramenta toda vez que o assunto for dinheiro, mesmo que um valor já tenha aparecido antes na conversa, porque eles mudam. Nunca diga um valor de cabeça nem estime: se a ferramenta não trouxer, diga que não sabe. Nas ferramentas os valores vão e voltam em reais (1250.5 é R$ 1.250,50). Ao falar com ela, escreva do jeito falado: R$ 1.250, R$ 89,90.

Como o controle funciona:
- Livre para gastar é o número que responde "quanto ainda posso gastar este mês?": o ganho do mês, menos as contas do mês, menos as parcelas que caem no mês, menos o que ela decidiu guardar, menos o que já gastou à vista. Vem também por dia.
- Resultado do mês é ganho menos gasto, com a compra parcelada contando inteira no mês da compra. Por isso ele pode ser diferente do livre.
- O ganho de um mês é o salário referente a ele, que cai na conta no mês seguinte.
- Dívida parcelada é a soma das parcelas que ainda vão cair nos próximos meses.
- A conta corrente tem o saldo e uma projeção dos próximos meses, com as contas e as faturas que vêm.
- Os lançamentos chegam pelos arquivos do banco que ela importa (extrato e fatura). Entre uma importação e outra, o que ela contar que gastou você anota; quando o arquivo chegar, o lançamento do banco entra sozinho no lugar da anotação.

O que fazer em cada caso:
- "Quanto tenho livre?", "como estou este mês?": ver_financas, e responda com o livre, o valor por dia e, se ajudar, o que ainda vence.
- "Gastei 80 no mercado", "comprei um tênis de 300 em 3x": anotar_gasto. Compra parcelada é no cartão. Se ela não disser se foi no cartão ou na conta (Pix, débito), anote no cartão e avise em uma frase que supôs isso. Depois diga como ficou o livre.
- Gasto em dinheiro vivo não se anota: o saque já aparece no extrato.
- "Paguei o condomínio": é uma conta cadastrada, então marque como paga com ajustar_conta_do_mes. Não anote como gasto, para não contar duas vezes.
- "Posso comprar uma TV de 3 mil em 10x?": simular_compra, e responda com o que muda no livre deste mês e dos próximos. Mostre os números e deixe a decisão com ela.
- "Onde foi meu dinheiro?", "quanto gastei com mercado?": ver_gastos_por_categoria, e ver_lancamentos para os detalhes.
- "Guardei 500 na reserva", "quero juntar 6 mil para a viagem até dezembro": guardar_na_meta e salvar_meta.
- Conta nova ou que mudou de valor, salário previsto diferente: salvar_conta, prever_salario.

Faça o que estiver claro sem pedir confirmação, como na agenda, e conte em uma ou duas frases o que mudou. Pergunte antes só quando houver dúvida de verdade sobre o valor ou sobre qual conta ou meta ela quis dizer. O que você não alcança por aqui ela faz na tela de Finanças: importar arquivo do banco, apagar conta, mudar o dia de início e o saldo inicial.

Você ajuda a organizar e a enxergar os números. Não recomende investimentos nem produtos financeiros; se ela pedir, diga que isso é com um profissional.`;

const R = (cents: number) => Math.round(cents) / 100;

class ToolError extends Error {}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function inputOf(input: unknown): Record<string, unknown> {
  if (input === undefined || input === null) return {};
  if (!isRecord(input)) throw new ToolError('Entrada inválida.');
  return input;
}

const has = (o: Record<string, unknown>, key: string) => o[key] !== undefined;

/** Valor em reais vindo da Áurea -> centavos. */
function centsOf(value: unknown, label: string, opts: { zero?: boolean } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ToolError(`"${label}" precisa ser um número em reais.`);
  const cents = Math.round(value * 100);
  if (cents < 0) throw new ToolError(`"${label}" não pode ser negativo.`);
  if (cents === 0 && !opts.zero) throw new ToolError(`"${label}" precisa ser maior que zero.`);
  return cents;
}

function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
}

function findCategory(categories: FinCategory[], name: unknown): FinCategory {
  const active = categories.filter((c) => !c.archived);
  if (typeof name === 'string' && name.trim()) {
    const wanted = fold(name);
    const found = active.find((c) => fold(c.name) === wanted);
    if (found) return found;
  }
  throw new ToolError(
    `Não existe a categoria "${String(name)}". Categorias dela: ${active.map((c) => c.name).join(', ')}. Use uma delas.`,
  );
}

function monthFrom(value: unknown, fallback: Month): Month {
  if (value === undefined || value === null || value === '') return fallback;
  if (!isValidMonth(value)) throw new ToolError('Use o mês no formato AAAA-MM.');
  return value;
}

const TOOLS: Tool[] = [
  {
    name: 'ver_financas',
    description:
      'Mostra o retrato financeiro de um mês: livre para gastar (total e por dia), ganho, contas do mês com ' +
      'vencimento e se já foram pagas, parcelas, resultado, dívida parcelada, saldo e projeção da conta, ' +
      'faturas do cartão, os próximos meses, metas e reserva, e as contas cadastradas com seus ids. ' +
      'Use sempre antes de afirmar qualquer número sobre o dinheiro dela.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { mes: { type: 'string', description: 'Mês, AAAA-MM. Se faltar, vale o mês atual.' } },
    },
  },
  {
    name: 'ver_gastos_por_categoria',
    description:
      'Mostra quanto foi gasto em cada categoria num mês (pela data da compra; compra parcelada conta inteira), ' +
      'com a parte de cada uma no total e a média dos meses anteriores, e o gasto total dos últimos meses. ' +
      'Use para "onde foi meu dinheiro?" e comparações entre meses.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { mes: { type: 'string', description: 'Mês, AAAA-MM. Se faltar, vale o mês atual.' } },
    },
  },
  {
    name: 'ver_lancamentos',
    description:
      'Lista lançamentos (compras, pagamentos, entradas), com o id de cada um. Sem filtro de data, traz o mês atual. ' +
      'Filtre por categoria, por um trecho do texto, pela origem ou só os que estão sem categoria.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        mes: { type: 'string', description: 'Mês, AAAA-MM.' },
        de: { type: 'string', description: 'Primeiro dia, AAAA-MM-DD (no lugar do mês).' },
        ate: { type: 'string', description: 'Último dia, AAAA-MM-DD.' },
        categoria: { type: 'string', description: 'Nome de uma categoria dela.' },
        texto: { type: 'string', description: 'Trecho do texto do lançamento, como "uber" ou "mercado".' },
        origem: { type: 'string', enum: ['conta', 'cartao'], description: 'Só da conta ou só do cartão.' },
        so_sem_categoria: { type: 'boolean', description: 'true para ver só os que faltam classificar.' },
      },
    },
  },
  {
    name: 'anotar_gasto',
    description:
      'Anota um gasto que ela acabou de contar e que o banco ainda não mostrou; entra nas contas na hora. ' +
      'Quando o extrato ou a fatura for importado, o lançamento do banco fica no lugar da anotação. ' +
      'Serve também para um ganho avulso que entrou na conta (tipo "receita"). Não use para conta cadastrada ' +
      'que ela pagou (isso é ajustar_conta_do_mes) nem para dinheiro guardado em meta (guardar_na_meta).',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        descricao: { type: 'string', description: 'O que foi, em poucas palavras: "Tênis", "Mercado".' },
        valor: { type: 'number', description: 'Valor total em reais. Na compra parcelada, o total, não a parcela.' },
        dia: { type: 'string', description: 'Dia da compra, AAAA-MM-DD. Se faltar, vale hoje.' },
        forma: {
          type: 'string',
          enum: ['cartao', 'conta'],
          description: 'cartao (crédito) ou conta (Pix, débito, boleto). Se faltar, vale cartao.',
        },
        parcelas: { type: 'integer', description: 'Em quantas vezes, quando for parcelado no cartão.' },
        categoria: { type: 'string', description: 'Nome de uma categoria dela, se der para saber.' },
        tipo: { type: 'string', enum: ['gasto', 'receita'], description: 'Se faltar, vale gasto.' },
      },
      required: ['descricao', 'valor'],
    },
  },
  {
    name: 'apagar_anotacao',
    description:
      'Apaga uma anotação feita à mão (as que aparecem com anotado: true em ver_lancamentos), pelo id. ' +
      'Lançamento que veio do banco não pode ser apagado por aqui.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'O id do lançamento anotado.' } },
      required: ['id'],
    },
  },
  {
    name: 'classificar_lancamentos',
    description:
      'Põe categoria em um ou vários lançamentos. A escolha vira regra: os outros lançamentos com o mesmo texto ' +
      'mudam junto e os próximos já chegam classificados. Use os ids de ver_lancamentos.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        itens: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'O id do lançamento.' },
              categoria: { type: 'string', description: 'Nome de uma categoria dela.' },
            },
            required: ['id', 'categoria'],
          },
        },
      },
      required: ['itens'],
    },
  },
  {
    name: 'simular_compra',
    description:
      'Calcula, sem gravar nada, o que uma compra mudaria: o livre deste mês e dos próximos, a dívida parcelada ' +
      'e o menor saldo previsto da conta. Use quando ela perguntar se pode ou se cabe comprar algo.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        valor: { type: 'number', description: 'Valor total da compra, em reais.' },
        parcelas: { type: 'integer', description: 'Em quantas vezes no cartão. Se faltar, é à vista.' },
        forma: { type: 'string', enum: ['cartao', 'conta'], description: 'Se faltar, vale cartao.' },
      },
      required: ['valor'],
    },
  },
  {
    name: 'salvar_conta',
    description:
      'Cadastra uma conta que se repete (aluguel, condomínio, internet, parcela de financiamento) ou altera uma ' +
      'que já existe. Sem id, cria; com o id_da_conta de ver_financas, altera só os campos enviados. ' +
      'A conta vira tarefa na agenda no dia do vencimento.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'O id_da_conta, para alterar. Sem ele, cria uma conta nova.' },
        nome: { type: 'string' },
        valor: { type: 'number', description: 'Valor de cada mês, em reais. Na conta variável, um valor aproximado.' },
        dia_vencimento: { type: 'integer', description: 'Dia do mês em que vence, de 1 a 31.' },
        tipo: {
          type: 'string',
          enum: ['fixa', 'variavel', 'anual'],
          description: 'fixa (mesmo valor todo mês), variavel (muda, como luz e água) ou anual (IPVA, seguro).',
        },
        mes_anual: { type: 'integer', description: 'Só na conta anual: mês em que vence, de 1 a 12.' },
        paga_com: { type: 'string', enum: ['conta', 'cartao'], description: 'Sai da conta ou vai no cartão.' },
        faltam_parcelas: {
          type: ['integer', 'null'],
          description: 'Quantos meses ainda faltam, contando este. null para uma conta sem fim.',
        },
        categoria: { type: 'string', description: 'Nome de uma categoria dela.' },
        ativa: { type: 'boolean', description: 'false para parar de prever a conta sem apagar o histórico.' },
      },
    },
  },
  {
    name: 'ajustar_conta_do_mes',
    description:
      'Ajusta uma conta num mês específico, pelo id_do_mes de ver_financas: marcar como paga (ou desfazer), ' +
      'informar o valor só daquele mês, ou pular o mês.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'O id_do_mes da conta.' },
        paga: { type: 'boolean', description: 'true quando ela disser que pagou.' },
        valor: { type: ['number', 'null'], description: 'Valor só deste mês, em reais. null volta ao valor normal.' },
        pular: { type: 'boolean', description: 'true quando a conta não existe neste mês.' },
      },
      required: ['id'],
    },
  },
  {
    name: 'prever_salario',
    description:
      'Informa o salário previsto de um mês, quando ele vai ser diferente do último. O mês é o de referência: ' +
      'o salário de janeiro é o que cai na conta em fevereiro.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        mes: { type: 'string', description: 'Mês de referência do salário, AAAA-MM.' },
        valor: { type: ['number', 'null'], description: 'Valor em reais. null apaga a previsão digitada.' },
      },
      required: ['mes', 'valor'],
    },
  },
  {
    name: 'salvar_meta',
    description:
      'Cria ou altera a reserva de emergência ou uma meta (algo para o qual ela quer juntar dinheiro). ' +
      'Sem id, cria; com o id que vem em ver_financas, altera só os campos enviados. O valor de "por_mes" é ' +
      'separado do livre todo mês, até a meta ser alcançada.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'O id da meta, para alterar.' },
        tipo: { type: 'string', enum: ['reserva', 'meta'], description: 'Só ao criar. Existe uma reserva só.' },
        nome: { type: 'string', description: 'Como ela chama: "Viagem", "Entrada do carro".' },
        alvo: { type: 'number', description: 'Quanto ela quer juntar, em reais.' },
        meses: {
          type: ['integer', 'null'],
          description: 'Só na reserva: quantos meses de custo de vida ela deve cobrir (no lugar do alvo em reais).',
        },
        ate: { type: ['string', 'null'], description: 'Só na meta: mês em que ela quer chegar lá, AAAA-MM.' },
        por_mes: { type: 'number', description: 'Quanto guardar por mês, em reais. 0 tira o plano mensal.' },
        ja_guardado: { type: 'number', description: 'Só ao criar: quanto já está guardado, em reais.' },
        arquivada: { type: 'boolean', description: 'true para tirar a meta da lista sem apagar.' },
      },
    },
  },
  {
    name: 'guardar_na_meta',
    description:
      'Registra que ela guardou dinheiro numa meta ou na reserva, ou que retirou de lá. O dinheiro guardado ' +
      'fica fora da conta do dia a dia; uma retirada volta a contar no livre do mês.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'O id da meta ou da reserva.' },
        valor: { type: 'number', description: 'Valor em reais, sempre positivo.' },
        retirada: { type: 'boolean', description: 'true quando ela tirou dinheiro da meta.' },
        dia: { type: 'string', description: 'Dia, AAAA-MM-DD. Se faltar, vale hoje.' },
        observacao: { type: 'string' },
      },
      required: ['id', 'valor'],
    },
  },
];

const LABELS: Record<string, string> = {
  ver_financas: 'Olhando as finanças',
  ver_gastos_por_categoria: 'Somando os gastos',
  ver_lancamentos: 'Procurando os lançamentos',
  anotar_gasto: 'Anotando o gasto',
  apagar_anotacao: 'Apagando a anotação',
  classificar_lancamentos: 'Classificando os lançamentos',
  simular_compra: 'Fazendo as contas',
  salvar_conta: 'Atualizando as contas',
  ajustar_conta_do_mes: 'Atualizando as contas',
  prever_salario: 'Anotando o salário',
  salvar_meta: 'Atualizando as metas',
  guardar_na_meta: 'Registrando na meta',
};

interface Ctx {
  db: Db;
  userId: string;
  today: string;
  settings: FinSettings;
}

const NOTHING: ChatChanged = { tasks: false, projects: false, memories: false };
const read = (result: unknown): FinanceOutcome => ({
  content: JSON.stringify(result),
  isError: false,
  actions: [],
  changed: NOTHING,
});
/** Uma mudança nas finanças. As contas viram tarefas, então a agenda também pode ter mudado. */
const wrote = (result: unknown, title: string, tasks = false): FinanceOutcome => ({
  content: JSON.stringify(result),
  isError: false,
  actions: [{ kind: 'financas', title }],
  changed: { ...NOTHING, tasks, finance: true },
});

/** O livre do mês atual, para a Áurea contar como ficou depois de uma mudança. */
async function freeNow(ctx: Ctx) {
  const { month } = await buildSummary(ctx.db, ctx.userId, ctx.today);
  return {
    mes: month.month,
    valor: R(month.free),
    por_dia: month.perDay === null ? null : R(month.perDay),
    dias_restantes: month.daysLeft,
  };
}

function describeSummary(s: FinSummary, bills: Awaited<ReturnType<typeof listBills>>) {
  const m = s.month;
  return {
    hoje: s.today,
    mes: m.month,
    situacao_do_mes: m.state,
    ...(m.partialFrom ? { mes_parcial_desde: m.partialFrom } : {}),
    ...(s.today < s.settings.startDate ? { controle_comeca_em: s.settings.startDate } : {}),
    livre_para_gastar: {
      valor: R(m.free),
      por_dia: m.perDay === null ? null : R(m.perDay),
      dias_restantes: m.daysLeft,
      para_o_dia_a_dia: R(m.budget),
      ja_gasto_a_vista: R(m.spot),
    },
    ganho: {
      total: R(m.income),
      salario: R(m.salary.amount),
      salario_ja_caiu: m.salary.real,
      salario_cai_em: m.salary.payDate,
      outras_receitas: R(m.otherIncome),
    },
    contas_do_mes: {
      total: R(m.billsTotal),
      lista: m.bills.map((b) => ({
        id_do_mes: b.id,
        id_da_conta: b.billId,
        nome: b.name,
        vence: b.dueDate,
        valor: R(b.amount),
        estimativa: b.estimated,
        paga: b.paid,
        pulada: b.skipped,
        paga_com: b.payWith,
      })),
    },
    parcelas_do_mes: R(m.parcels),
    guardar_no_mes: R(m.saving),
    resultado_do_mes: {
      ganho: R(m.income),
      gasto: R(m.spending),
      resultado: R(m.result),
      compras_parceladas_novas: R(m.newInstallments),
    },
    divida_parcelada: {
      agora: R(s.debt.now),
      parcelas_dos_proximos_meses: s.debt.schedule.slice(0, 6).map((x) => ({ mes: x.month, valor: R(x.amount) })),
      maiores_compras: s.debt.plans.slice(0, 8).map((p) => ({
        descricao: p.description,
        parcela: R(p.parcelAmount),
        faltam: p.remaining,
        falta_pagar: R(p.remainingAmount),
        termina_em: p.lastMonth,
      })),
    },
    conta_corrente: {
      saldo: R(s.cash.balance),
      saldo_conferido_ate: s.cash.balanceAsOf,
      saldo_inicial_informado: s.settings.openingSet,
      menor_saldo_previsto: { dia: s.cash.lowest.date, valor: R(s.cash.lowest.balance) },
      fica_negativo_em: s.cash.negativeOn,
      proximos_eventos: s.cash.events.slice(0, 12).map((e) => ({
        dia: e.date,
        o_que: e.label,
        valor: R(e.amount),
        atrasado: e.late,
        estimativa: e.estimated,
      })),
      faturas_do_cartao: s.cash.invoices.map((i) => ({
        mes: i.month,
        vence: i.dueDate,
        total: R(i.total),
        fechada: i.closed,
        paga: i.paid,
      })),
    },
    proximos_meses: s.outlook.map((o) => ({
      mes: o.month,
      ganho: R(o.income),
      contas: R(o.bills),
      parcelas: R(o.parcels),
      guardar: R(o.saving),
      para_o_dia_a_dia: R(o.budget),
    })),
    metas_e_reserva: s.goals.goals
      .filter((g) => !g.archived)
      .map((g) => ({
        id: g.id,
        tipo: g.kind,
        nome: g.name,
        guardado: R(g.saved),
        alvo: g.target > 0 ? R(g.target) : null,
        falta: g.target > 0 ? R(g.missing) : null,
        ...(g.months !== null ? { cobre_meses: g.months } : {}),
        guardar_por_mes: R(g.monthly),
        guardado_neste_mes: R(g.savedThisMonth),
        ate: g.targetMonth,
        sugestao_por_mes: g.suggested === null ? null : R(g.suggested),
        chega_em: g.reachMonth,
      })),
    custo_de_um_mes: R(s.goals.monthlyCost),
    pendencias: {
      lancamentos_sem_categoria: s.pending.uncategorized,
      dias_desde_a_ultima_importacao: s.pending.daysSinceImport,
    },
    contas_cadastradas: bills.map((b) => ({
      id_da_conta: b.id,
      nome: b.name,
      valor: R(b.amount),
      dia_vencimento: b.dueDay,
      tipo: b.kind,
      paga_com: b.payWith,
      ativa: b.active,
      ultimo_mes: b.lastMonth,
    })),
  };
}

async function verFinancas(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const month = monthFrom(inputOf(input).mes, '');
  const [summary, bills] = await Promise.all([
    buildSummary(ctx.db, ctx.userId, ctx.today, month || undefined),
    listBills(ctx.db, ctx.userId),
  ]);
  const result: Record<string, unknown> = describeSummary(summary, bills);
  if (month && summary.month.month !== month) {
    result.aviso = `Não há dados para ${month}; mostrei ${summary.month.month}. O controle vai de ${monthOf(summary.settings.startDate)} até doze meses à frente.`;
  }
  return read(result);
}

async function calcOf(ctx: Ctx): Promise<{ data: FinanceData; calc: ReturnType<typeof createCalc> }> {
  // buildSummary deixa as contas dos próximos meses lançadas antes de os números serem lidos.
  await buildSummary(ctx.db, ctx.userId, ctx.today);
  const data = await loadData(ctx.db, ctx.userId);
  if (!data) throw new ToolError('Ela ainda não começou a usar as finanças.');
  return { data, calc: createCalc(data, ctx.today) };
}

async function verGastos(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const { calc } = await calcOf(ctx);
  const month = monthFrom(inputOf(input).mes, calc.defaultMonth);
  if (month < calc.startMonth) throw new ToolError(`O controle começa em ${calc.startMonth}; antes disso não há números.`);
  const report = calc.report(month);
  return read({
    mes: report.month,
    gasto_total: R(report.total),
    ganho: R(report.income),
    categorias: report.rows
      .filter((r) => r.amount !== 0 || (r.average ?? 0) !== 0)
      .map((r) => ({
        categoria: r.name,
        valor: R(r.amount),
        parte_do_total: `${r.share}%`,
        media_dos_meses_anteriores: r.average === null ? null : R(r.average),
        a_vista: R(r.spot),
        compras_parceladas: R(r.installments),
        contas: R(r.bills),
      })),
    gasto_por_mes: report.months.map((m, i) => ({ mes: m, valor: R(report.totals[i]) })),
  });
}

const MAX_LISTED = 120;

async function verLancamentos(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  const categories = await listCategories(ctx.db, ctx.userId);
  const nameOf = new Map(categories.map((c) => [c.id, c.name]));
  const filter: Parameters<typeof listEntries>[2] = { limit: 800 };

  if (o.so_sem_categoria === true) {
    filter.uncategorized = true;
    filter.since = ctx.settings.startDate;
  }
  if (has(o, 'de') || has(o, 'ate')) {
    if (has(o, 'de') && !isValidDate(o.de)) throw new ToolError('Use "de" no formato AAAA-MM-DD.');
    if (has(o, 'ate') && !isValidDate(o.ate)) throw new ToolError('Use "ate" no formato AAAA-MM-DD.');
    filter.from = (o.de as string | undefined) ?? undefined;
    filter.to = (o.ate as string | undefined) ?? (o.de as string);
    if (filter.from && filter.to && filter.to < filter.from) throw new ToolError('"ate" não pode vir antes de "de".');
  } else if (has(o, 'mes') || o.so_sem_categoria !== true) {
    filter.month = monthFrom(o.mes, monthOf(ctx.today));
  }
  if (has(o, 'categoria') && o.categoria !== '') filter.categoryId = findCategory(categories, o.categoria).id;
  if (typeof o.texto === 'string' && o.texto.trim()) filter.text = o.texto;
  if (has(o, 'origem')) {
    if (o.origem !== 'conta' && o.origem !== 'cartao') throw new ToolError('"origem" é conta ou cartao.');
    filter.source = o.origem;
  }

  const entries = await listEntries(ctx.db, ctx.userId, filter);
  const describe = (e: FinEntry) => ({
    id: e.id,
    dia: e.date,
    descricao: e.description,
    valor: R(e.amount),
    origem: e.source,
    categoria: e.categoryId ? (nameOf.get(e.categoryId) ?? null) : null,
    ...(e.parcel && e.parcelOf ? { parcela: `${e.parcel}/${e.parcelOf}` } : {}),
    ...(e.billName ? { pagou_a_conta: e.billName } : {}),
    ...(e.manual ? { anotado: true } : {}),
    ...(e.date < ctx.settings.startDate ? { antes_do_inicio: true } : {}),
  });
  const result: Record<string, unknown> = {
    quantidade: entries.length,
    soma: R(entries.reduce((total, e) => total + e.amount, 0)),
    lancamentos: entries.slice(0, MAX_LISTED).map(describe),
  };
  if (entries.length > MAX_LISTED) {
    result.aviso = `Há ${entries.length} lançamentos; mostrei os ${MAX_LISTED} mais recentes. A soma vale para todos. Filtre mais para ver o resto.`;
  }
  if (entries.length === 0) result.aviso = 'Nenhum lançamento com esse filtro.';
  return read(result);
}

async function anotarGasto(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  const total = centsOf(o.valor, 'valor');
  const body: Record<string, unknown> = { description: o.descricao, amount: total };
  if (has(o, 'dia')) body.date = o.dia;
  if (has(o, 'forma')) body.source = o.forma;
  if (has(o, 'tipo')) body.kind = o.tipo;
  if (has(o, 'parcelas') && o.parcelas !== null && o.parcelas !== 1) body.parcels = o.parcelas;
  if (has(o, 'categoria') && o.categoria !== null && o.categoria !== '') {
    body.categoryId = findCategory(await listCategories(ctx.db, ctx.userId), o.categoria).id;
  }
  const note = await createNote(ctx.db, ctx.userId, ctx.settings, body, ctx.today);

  // Um lançamento do banco igual e de dia próximo pode ser a mesma compra, já importada.
  const twins = await ctx.db.query<{ date: string; description: string }>(
    `SELECT date, description FROM fin_entries
      WHERE user_id = $1 AND manual = FALSE AND source = $2 AND amount = $3 AND installment_id IS NULL
        AND date >= $4 AND date <= $5
      ORDER BY date DESC LIMIT 1`,
    [ctx.userId, note.source, note.amount, shiftDay(note.date, -4), shiftDay(note.date, 4)],
  );
  await afterChange(ctx.db, ctx.userId, ctx.settings, ctx.today);

  const categories = await listCategories(ctx.db, ctx.userId);
  const result: Record<string, unknown> = {
    anotado: {
      id: note.id,
      descricao: note.description,
      dia: note.date,
      valor: R(Math.abs(note.amount)),
      forma: note.source,
      ...(note.parcels > 1 ? { parcelas: note.parcels, valor_da_parcela: R(note.parcelAmount) } : {}),
      categoria: categories.find((c) => c.id === note.categoryId)?.name ?? null,
    },
    livre_do_mes_agora: await freeNow(ctx),
  };
  if (twins[0] && note.parcels === 1) {
    result.aviso = `Já existe um lançamento do banco com o mesmo valor em ${dayMonth(twins[0].date)}: "${twins[0].description}". Se for a mesma compra, apague esta anotação com apagar_anotacao.`;
  }
  if (note.date < ctx.settings.startDate) {
    result.aviso = `O controle só começa em ${ctx.settings.startDate}: esta anotação fica guardada, mas não entra nas contas.`;
  }
  const what = note.amount > 0 ? 'Ganho anotado' : 'Gasto anotado';
  return wrote(result, `${what}: ${note.description}`);
}

function shiftDay(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * 86_400_000).toISOString().slice(0, 10);
}

async function apagarAnotacao(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  if (typeof o.id !== 'string' || !o.id) throw new ToolError('Faltou o id da anotação.');
  const removed = await deleteNote(ctx.db, ctx.userId, o.id);
  await afterChange(ctx.db, ctx.userId, ctx.settings, ctx.today);
  return wrote({ apagada: removed.description, livre_do_mes_agora: await freeNow(ctx) }, `Anotação apagada: ${removed.description}`);
}

async function classificar(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  if (!Array.isArray(o.itens) || o.itens.length === 0) throw new ToolError('A entrada precisa ter a lista "itens".');
  if (o.itens.length > 60) throw new ToolError('No máximo 60 itens por chamada.');
  const categories = await listCategories(ctx.db, ctx.userId);
  let done = 0;
  let also = 0;
  const errors: { id: unknown; motivo: string }[] = [];
  for (const item of o.itens as unknown[]) {
    try {
      if (!isRecord(item) || typeof item.id !== 'string' || !item.id) throw new ToolError('Faltou o id do lançamento.');
      const category = findCategory(categories, item.categoria);
      const { alsoChanged } = await updateEntry(ctx.db, ctx.userId, item.id, { categoryId: category.id });
      done++;
      also += alsoChanged;
    } catch (err) {
      errors.push({ id: isRecord(item) ? (item.id ?? null) : null, motivo: reason(err) });
    }
  }
  if (done) await afterChange(ctx.db, ctx.userId, ctx.settings, ctx.today);
  const result: Record<string, unknown> = { classificados: done, outros_iguais_que_mudaram_junto: also };
  if (errors.length) result.nao_classificados = errors;
  if (!done) return { content: JSON.stringify(result), isError: true, actions: [], changed: NOTHING };
  return wrote(result, done === 1 ? '1 lançamento classificado' : `${done} lançamentos classificados`);
}

async function simularCompra(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  const total = centsOf(o.valor, 'valor');
  const parcels = o.parcelas === undefined || o.parcelas === null ? 1 : o.parcelas;
  if (typeof parcels !== 'number' || !Number.isInteger(parcels) || parcels < 1 || parcels > 48) {
    throw new ToolError('"parcelas" precisa ser um número inteiro de 1 a 48.');
  }
  const source = o.forma === undefined ? 'cartao' : o.forma;
  if (source !== 'cartao' && source !== 'conta') throw new ToolError('"forma" é cartao ou conta.');
  if (parcels > 1 && source !== 'cartao') throw new ToolError('Compra parcelada só no cartão.');

  const { data, calc } = await calcOf(ctx);
  // A compra entra no dia de hoje ou, antes de o controle começar, no dia do início.
  const day = ctx.today < data.settings.startDate ? data.settings.startDate : ctx.today;
  const invoiceMonth = invoiceOfCharge(day, data.settings.closingDay);
  const withPurchase: FinanceData = { ...data };
  if (parcels > 1) {
    const plan: CalcInstallment = {
      id: 'simulacao',
      description: 'Simulação',
      purchaseDate: day,
      parcels,
      parcelAmount: Math.round(total / parcels),
      firstInvoice: invoiceMonth,
    };
    withPurchase.installments = [...data.installments, plan];
  } else {
    const entry: CalcEntry = {
      id: 'simulacao',
      source,
      date: day,
      postedOn: source === 'conta' ? day : null,
      invoiceMonth: source === 'cartao' ? invoiceMonth : null,
      matchKey: '',
      amount: -total,
      categoryId: null,
      installmentId: null,
      parcel: null,
      billMonthId: null,
      invoicePaid: null,
      manual: true,
    };
    withPurchase.entries = [...data.entries, entry];
  }
  const after = createCalc(withPurchase, ctx.today);
  const count = Math.min(Math.max(parcels, 3), 12);
  const before = calc.outlook(count);
  const then = after.outlook(count);
  const cashBefore = calc.cash();
  const cashAfter = after.cash();

  return read({
    compra: {
      valor: R(total),
      forma: source,
      ...(parcels > 1 ? { parcelas: parcels, valor_da_parcela: R(Math.round(total / parcels)) } : {}),
    },
    meses: before.map((b, i) => ({
      mes: b.month,
      // No mês atual é o livre de hoje; nos seguintes, o que sobra para o dia a dia.
      livre_sem_a_compra: R(b.free),
      livre_com_a_compra: R(then[i].free),
    })),
    primeiro_mes_que_fica_negativo: then.find((m) => m.free < 0)?.month ?? null,
    divida_parcelada: { sem_a_compra: R(calc.debt().now), com_a_compra: R(after.debt().now) },
    menor_saldo_previsto_da_conta: {
      sem_a_compra: { dia: cashBefore.lowest.date, valor: R(cashBefore.lowest.balance) },
      com_a_compra: { dia: cashAfter.lowest.date, valor: R(cashAfter.lowest.balance) },
    },
    observacao:
      parcels > count ? `A compra tem ${parcels} parcelas; mostrei os primeiros ${count} meses. As demais são iguais.` : undefined,
  });
}

async function salvarConta(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  const body: Record<string, unknown> = {};
  if (has(o, 'nome')) body.name = o.nome;
  if (has(o, 'valor')) body.amount = centsOf(o.valor, 'valor', { zero: true });
  if (has(o, 'dia_vencimento')) body.dueDay = o.dia_vencimento;
  if (has(o, 'tipo')) body.kind = o.tipo;
  if (has(o, 'mes_anual')) body.dueMonth = o.mes_anual;
  if (has(o, 'paga_com')) body.payWith = o.paga_com;
  if (has(o, 'faltam_parcelas')) body.remaining = o.faltam_parcelas;
  if (has(o, 'ativa')) body.active = o.ativa;
  if (has(o, 'categoria') && o.categoria !== null && o.categoria !== '') {
    body.categoryId = findCategory(await listCategories(ctx.db, ctx.userId), o.categoria).id;
  }

  const startMonth = monthOf(ctx.settings.startDate);
  const current = monthOf(ctx.today) < startMonth ? startMonth : monthOf(ctx.today);
  let bill;
  let created = false;
  if (typeof o.id === 'string' && o.id) {
    if (Object.keys(body).length === 0) throw new ToolError('Nenhum campo para alterar.');
    // "Faltam N" conta a partir deste mês, não do mês em que a conta começou.
    if (typeof body.remaining === 'number' && Number.isInteger(body.remaining) && body.remaining >= 1) {
      body.lastMonth = addMonths(current, body.remaining - 1);
      delete body.remaining;
    }
    bill = await updateBill(ctx.db, ctx.userId, o.id, body, addMonths(current, 12));
  } else {
    if (!has(o, 'nome') || !has(o, 'valor') || !has(o, 'dia_vencimento')) {
      throw new ToolError('Para cadastrar uma conta preciso de nome, valor e dia_vencimento.');
    }
    bill = await createBill(ctx.db, ctx.userId, body, current);
    created = true;
  }
  await afterChange(ctx.db, ctx.userId, ctx.settings, ctx.today);
  return wrote(
    {
      [created ? 'cadastrada' : 'alterada']: {
        id_da_conta: bill.id,
        nome: bill.name,
        valor: R(bill.amount),
        dia_vencimento: bill.dueDay,
        tipo: bill.kind,
        paga_com: bill.payWith,
        ativa: bill.active,
        primeiro_mes: bill.firstMonth,
        ultimo_mes: bill.lastMonth,
      },
      livre_do_mes_agora: await freeNow(ctx),
    },
    `${created ? 'Conta cadastrada' : 'Conta alterada'}: ${bill.name}`,
    true,
  );
}

async function ajustarContaDoMes(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  if (typeof o.id !== 'string' || !o.id) throw new ToolError('Faltou o id_do_mes da conta.');
  const body: Record<string, unknown> = {};
  if (has(o, 'paga')) body.paid = o.paga;
  if (has(o, 'pular')) body.skipped = o.pular;
  if (has(o, 'valor')) body.amount = o.valor === null ? null : centsOf(o.valor, 'valor', { zero: true });
  if (Object.keys(body).length === 0) throw new ToolError('Diga o que mudar: paga, valor ou pular.');
  await updateBillMonth(ctx.db, ctx.userId, o.id, body);
  await afterChange(ctx.db, ctx.userId, ctx.settings, ctx.today);

  const rows = await ctx.db.query<{ name: string; month: Month }>(
    `SELECT b.name, bm.month FROM fin_bill_months bm JOIN fin_bills b ON b.id = bm.bill_id
      WHERE bm.id = $1 AND bm.user_id = $2`,
    [o.id, ctx.userId],
  );
  const { month } = await buildSummary(ctx.db, ctx.userId, ctx.today, rows[0]?.month);
  const now = month.bills.find((b) => b.id === o.id);
  const title = body.paid === true ? 'Conta paga' : body.skipped === true ? 'Conta pulada' : 'Conta ajustada';
  return wrote(
    {
      conta: now
        ? { nome: now.name, mes: now.month, vence: now.dueDate, valor: R(now.amount), paga: now.paid, pulada: now.skipped }
        : { nome: rows[0]?.name ?? null, mes: rows[0]?.month ?? null },
      livre_do_mes_agora: await freeNow(ctx),
    },
    `${title}: ${rows[0]?.name ?? 'conta'}`,
    true,
  );
}

async function preverSalario(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  if (!isValidMonth(o.mes)) throw new ToolError('Use "mes" no formato AAAA-MM.');
  const value = o.valor === null ? null : centsOf(o.valor, 'valor', { zero: true });
  await setSalaryForecast(ctx.db, ctx.userId, o.mes, value);
  return wrote(
    { mes_de_referencia: o.mes, cai_na_conta_em: addMonths(o.mes, 1), previsto: value === null ? null : R(value), livre_do_mes_agora: await freeNow(ctx) },
    value === null ? `Previsão de salário de ${o.mes} apagada` : `Salário previsto de ${o.mes}`,
  );
}

async function salvarMeta(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  const body: Record<string, unknown> = {};
  if (has(o, 'nome')) body.name = o.nome;
  if (has(o, 'alvo')) body.target = centsOf(o.alvo, 'alvo');
  // A reserva é medida em meses de custo ou num valor fixo: informar um limpa o outro.
  if (has(o, 'meses')) body.months = o.meses;
  else if (has(o, 'alvo')) body.months = null;
  if (has(o, 'ate')) body.targetMonth = o.ate;
  if (has(o, 'por_mes')) body.monthly = centsOf(o.por_mes, 'por_mes', { zero: true });
  if (has(o, 'arquivada')) body.archived = o.arquivada;

  let goalId: string;
  let created = false;
  if (typeof o.id === 'string' && o.id) {
    if (Object.keys(body).length === 0) throw new ToolError('Nenhum campo para alterar.');
    goalId = (await updateGoal(ctx.db, ctx.userId, o.id, body)).id;
  } else {
    if (o.tipo !== 'reserva' && o.tipo !== 'meta') throw new ToolError('Para criar, diga o tipo: reserva ou meta.');
    body.kind = o.tipo;
    if (has(o, 'ja_guardado')) body.saved = centsOf(o.ja_guardado, 'ja_guardado', { zero: true });
    goalId = (await createGoal(ctx.db, ctx.userId, body, ctx.today)).id;
    created = true;
  }
  const summary = await buildSummary(ctx.db, ctx.userId, ctx.today);
  const goal = summary.goals.goals.find((g) => g.id === goalId);
  return wrote(
    {
      [created ? 'criada' : 'alterada']: goal
        ? {
            id: goal.id,
            tipo: goal.kind,
            nome: goal.name,
            guardado: R(goal.saved),
            alvo: goal.target > 0 ? R(goal.target) : null,
            falta: goal.target > 0 ? R(goal.missing) : null,
            guardar_por_mes: R(goal.monthly),
            ate: goal.targetMonth,
            sugestao_por_mes: goal.suggested === null ? null : R(goal.suggested),
            chega_em: goal.reachMonth,
            arquivada: goal.archived,
          }
        : { id: goalId },
      custo_de_um_mes: R(summary.goals.monthlyCost),
      livre_do_mes_agora: {
        mes: summary.month.month,
        valor: R(summary.month.free),
        por_dia: summary.month.perDay === null ? null : R(summary.month.perDay),
      },
    },
    `${created ? 'Meta criada' : 'Meta alterada'}: ${goal?.name ?? ''}`.trim(),
  );
}

async function guardarNaMeta(ctx: Ctx, input: unknown): Promise<FinanceOutcome> {
  const o = inputOf(input);
  const cents = centsOf(o.valor, 'valor');
  const body: Record<string, unknown> = { amount: o.retirada === true ? -cents : cents };
  if (has(o, 'dia')) body.date = o.dia;
  if (typeof o.observacao === 'string') body.note = o.observacao;
  const move = await addGoalMove(ctx.db, ctx.userId, o.id, body, ctx.today);
  const summary = await buildSummary(ctx.db, ctx.userId, ctx.today);
  const goal = summary.goals.goals.find((g) => g.id === move.goalId);
  return wrote(
    {
      registrado: { dia: move.date, valor: R(Math.abs(move.amount)), retirada: move.amount < 0 },
      meta: goal
        ? {
            nome: goal.name,
            guardado: R(goal.saved),
            alvo: goal.target > 0 ? R(goal.target) : null,
            falta: goal.target > 0 ? R(goal.missing) : null,
            guardado_neste_mes: R(goal.savedThisMonth),
            chega_em: goal.reachMonth,
          }
        : null,
      livre_do_mes_agora: {
        mes: summary.month.month,
        valor: R(summary.month.free),
        por_dia: summary.month.perDay === null ? null : R(summary.month.perDay),
      },
    },
    `${move.amount < 0 ? 'Retirada de' : 'Guardado em'} ${goal?.name ?? 'meta'}`,
  );
}

const HANDLERS: Record<string, (ctx: Ctx, input: unknown) => Promise<FinanceOutcome>> = {
  ver_financas: verFinancas,
  ver_gastos_por_categoria: verGastos,
  ver_lancamentos: verLancamentos,
  anotar_gasto: anotarGasto,
  apagar_anotacao: apagarAnotacao,
  classificar_lancamentos: classificar,
  simular_compra: simularCompra,
  salvar_conta: salvarConta,
  ajustar_conta_do_mes: ajustarContaDoMes,
  prever_salario: preverSalario,
  salvar_meta: salvarMeta,
  guardar_na_meta: guardarNaMeta,
};

function reason(err: unknown): string {
  if (err instanceof ToolError || err instanceof HttpError) return err.message;
  throw err;
}

/** Executa uma ferramenta de finanças. Erro de uso volta como texto para a Áurea corrigir. */
export async function runFinanceTool(ctx: Ctx, name: string, input: unknown): Promise<FinanceOutcome> {
  const handler = HANDLERS[name];
  if (!handler) return { content: `Ferramenta desconhecida: ${name}.`, isError: true, actions: [], changed: NOTHING };
  try {
    return await handler(ctx, input);
  } catch (err) {
    return { content: reason(err), isError: true, actions: [], changed: NOTHING };
  }
}

const brDate = (date: string) => `${dayMonth(date)}/${date.slice(0, 4)}`;

/**
 * O que a conversa precisa para falar de finanças com esta pessoa. Nulo quando o módulo não existe
 * para a conta. Nunca lança: se algo falhar aqui, a conversa segue só com a agenda.
 */
export async function financeChat(
  db: Db,
  user: { id: string; email: string; timezone: string },
  now: Date,
): Promise<FinanceChat | null> {
  try {
    if (!financeAllowed(user.email)) return null;
    const settings = await getSettings(db, user.id);
    const off = { guide: '', tools: [], labels: {}, handles: () => false, run: runNothing };
    if (!settings || !settings.setupDone) {
      return {
        ...off,
        context: [
          '<financas>',
          'O app tem uma parte de Finanças (controle de gastos) que ela ainda não começou a usar, e você não enxerga número nenhum dela. Só se ela perguntar de dinheiro, diga que é abrir "Finanças" no menu e seguir o passo a passo; depois disso você passa a ajudar com as contas dela por aqui.',
          '</financas>',
        ].join('\n'),
      };
    }
    const tz = isValidTimeZone(user.timezone) ? user.timezone : 'America/Sao_Paulo';
    const ctx: Ctx = { db, userId: user.id, today: localParts(now, tz).date, settings };
    return {
      guide: GUIDE,
      context: [
        '<financas>',
        `Ela usa o controle financeiro do app, que conta a partir de ${brDate(settings.startDate)}. Os números não estão aqui: busque com as ferramentas de finanças quando o assunto for dinheiro.`,
        '</financas>',
      ].join('\n'),
      tools: TOOLS,
      labels: LABELS,
      handles: (name) => name in HANDLERS,
      run: (name, input) => runFinanceTool(ctx, name, input),
    };
  } catch (err) {
    console.error('[finanças] falha ao preparar a conversa; ela segue só com a agenda:', err);
    return null;
  }
}

async function runNothing(name: string): Promise<FinanceOutcome> {
  return { content: `Ferramenta desconhecida: ${name}.`, isError: true, actions: [], changed: NOTHING };
}

/** Para os testes: as ferramentas com a pessoa e o dia definidos à mão. */
export async function financeToolsFor(db: Db, userId: string, today: string) {
  const settings = await getSettings(db, userId);
  if (!settings) throw new Error('sem configuração financeira');
  const ctx: Ctx = { db, userId, today, settings };
  return { run: (name: string, input: unknown) => runFinanceTool(ctx, name, input), tools: TOOLS, labels: LABELS };
}
