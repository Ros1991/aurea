// Conversões entre a hora "de parede" da agenda (dia + HH:MM no fuso da pessoa) e instantes reais.

interface Parts {
  y: number;
  m: number;
  d: number;
  h: number;
  min: number;
  s: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(tz, f);
  }
  return f;
}

function partsIn(instant: Date, tz: string): Parts {
  const out: Record<string, number> = {};
  for (const part of formatterFor(tz).formatToParts(instant)) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return { y: out.year, m: out.month, d: out.day, h: out.hour, min: out.minute, s: out.second };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Dia e hora locais de um instante, no fuso informado. */
export function localParts(instant: Date, tz: string): { date: string; time: string } {
  const p = partsIn(instant, tz);
  return { date: `${p.y}-${pad(p.m)}-${pad(p.d)}`, time: `${pad(p.h)}:${pad(p.min)}` };
}

function offsetMs(ts: number, tz: string): number {
  const p = partsIn(new Date(ts), tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** Instante real de um dia + HH:MM vistos no fuso informado. */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min);
  const first = offsetMs(wall, tz);
  let ts = wall - first;
  // Perto de uma virada de horário de verão o deslocamento pode mudar: confere uma segunda vez.
  const second = offsetMs(ts, tz);
  if (second !== first) ts = wall - second;
  return new Date(ts);
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
