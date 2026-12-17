// Datas da agenda são sempre texto AAAA-MM-DD, no horário local de quem está usando.

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const pad = (n: number) => String(n).padStart(2, '0');

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

export function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Mês de uma data, no formato AAAA-MM. */
export function ymOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 1 + n, 1);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`;
}

export function daysOfMonth(ym: string): string[] {
  const [y, m] = ym.split('-').map(Number);
  const count = new Date(y, m, 0).getDate();
  return Array.from({ length: count }, (_, i) => `${ym}-${pad(i + 1)}`);
}

export function monthName(ym: string): string {
  return MONTHS[Number(ym.slice(5, 7)) - 1];
}

/** "Seg 14/12", como na planilha. */
export function dayLabel(date: string): string {
  const [y, m, d] = parts(date);
  return `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${pad(d)}/${pad(m)}`;
}

/** "14/12". */
export function shortDate(date: string): string {
  const [, m, d] = parts(date);
  return `${pad(d)}/${pad(m)}`;
}

/** Soma minutos a um horário HH:MM, sem passar de 23:59. */
export function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + minutes));
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** Próxima meia hora cheia a partir de agora (ex.: 14:12 vira 14:30). */
export function nextHalfHour(): string {
  const now = new Date();
  const total = Math.min(23 * 60 + 30, Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / 30) * 30);
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}
