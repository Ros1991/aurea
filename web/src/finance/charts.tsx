import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { dayMonth, formatMoney, monthName, type CashEvent } from '../../../shared/finance';

// Gráficos do módulo financeiro, desenhados em SVG na largura real do cartão (o texto não encolhe
// no celular). Cada um responde ao toque, ao mouse e ao teclado, e tem uma versão em tabela ao lado.

const MARGIN = { top: 18, right: 14, bottom: 26, left: 46 };

/** Largura em pixels do elemento, acompanhando mudanças de tamanho da tela. */
function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Marcas do eixo em números redondos, cobrindo de `min` a `max` (em centavos). */
function ticksFor(min: number, max: number, target = 4): number[] {
  const range = Math.max(max - min, 10_000);
  const rough = range / target;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / pow;
  const step = Math.max((unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow, 100);
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= Math.ceil(max / step) * step + step / 2; v += step) {
    ticks.push(Math.round(v));
  }
  return ticks;
}

/** Rótulo do eixo, em reais: por extenso até 10 mil, abreviado ("12 mil") quando o eixo passa disso. */
function tickLabel(cents: number, compact: boolean): string {
  const reais = cents / 100;
  if (!compact || cents === 0) return reais.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  return `${(reais / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
}

export interface TipRow {
  label: string;
  value: number;
  /** A linha principal do balão: aparece em destaque. */
  strong?: boolean;
  sign?: boolean;
}

function Tip({ x, width, title, rows }: { x: number; width: number; title: string; rows: TipRow[] }) {
  // O balão acompanha a marca, sem sair do cartão.
  const left = Math.min(Math.max(x, 96), Math.max(width - 96, 96));
  return (
    <div className="fin-tip" style={{ left }} role="status">
      <p className="fin-tip-title">{title}</p>
      {rows.map((row) => (
        <p key={row.label} className={row.strong ? 'fin-tip-row strong' : 'fin-tip-row'}>
          <b>{formatMoney(row.value, { sign: row.sign })}</b>
          <span>{row.label}</span>
        </p>
      ))}
    </div>
  );
}

// ---------- Colunas (resultado mês a mês, parcelas dos próximos meses) ----------

export interface Column {
  key: string;
  /** Rótulo curto no eixo ("jan/27"). */
  label: string;
  /** Título do balão ("janeiro de 2027"). */
  title: string;
  value: number;
  /** Mês ainda em aberto: a coluna fica mais clara. */
  open?: boolean;
  rows: TipRow[];
}

interface ColumnChartProps {
  columns: Column[];
  /** O que o gráfico mostra, para quem usa leitor de tela. */
  label: string;
  height?: number;
  /** Os valores são totais (gasto, parcelas), não sobra ou falta: o rótulo sai sem o sinal de mais. */
  plain?: boolean;
}

/** Colunas a partir do zero: para cima quando sobra, para baixo quando falta. */
export function ColumnChart({ columns, label, height = 220, plain = false }: ColumnChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const values = columns.map((c) => c.value);
  const ticks = ticksFor(Math.min(0, ...values), Math.max(0, ...values));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const compact = Math.max(Math.abs(lo), Math.abs(hi)) >= 1_000_000;

  const plotW = Math.max(width - MARGIN.left - MARGIN.right, 10);
  const plotH = height - MARGIN.top - MARGIN.bottom;
  const y = (v: number) => MARGIN.top + ((hi - v) / (hi - lo)) * plotH;
  const band = plotW / Math.max(columns.length, 1);
  const barW = Math.max(Math.min(24, band - 4), 2);
  const center = (i: number) => MARGIN.left + band * (i + 0.5);
  const every = Math.max(1, Math.ceil(46 / band));
  const last = columns.length - 1;

  /** Coluna com a ponta arredondada e a base reta, encostada na linha do zero. */
  const bar = (i: number, value: number): string => {
    const x0 = center(i) - barW / 2;
    const x1 = x0 + barW;
    const base = y(0);
    const tip = y(value);
    const r = Math.min(4, Math.abs(base - tip), barW / 2);
    const dir = value >= 0 ? 1 : -1;
    return `M${x0},${base} V${tip + r * dir} Q${x0},${tip} ${x0 + r},${tip} H${x1 - r} Q${x1},${tip} ${x1},${tip + r * dir} V${base} Z`;
  };

  const shown = active !== null ? columns[active] : null;

  return (
    <div className="fin-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="group" aria-label={label}>
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(t)}
                y2={y(t)}
                className={t === 0 ? 'fin-axis' : 'fin-gridline'}
              />
              <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fin-tick">
                {tickLabel(t, compact)}
              </text>
            </g>
          ))}

          {columns.map((c, i) => (
            <g
              key={c.key}
              tabIndex={0}
              role="img"
              aria-label={`${c.title}: ${c.rows.map((r) => `${r.label} ${formatMoney(r.value, { sign: r.sign })}`).join(', ')}`}
              className="fin-col"
              onPointerEnter={() => setActive(i)}
              onPointerDown={() => setActive(i)}
              onPointerLeave={() => setActive((a) => (a === i ? null : a))}
              onFocus={() => setActive(i)}
              onBlur={() => setActive((a) => (a === i ? null : a))}
            >
              {/* A área de toque é a faixa inteira do mês, não só a coluna. */}
              <rect x={MARGIN.left + band * i} y={MARGIN.top} width={band} height={plotH} fill="transparent" />
              {c.value !== 0 && (
                <path
                  d={bar(i, c.value)}
                  className={`fin-bar ${c.value >= 0 ? 'pos' : 'neg'}${c.open ? ' open' : ''}${active === i ? ' on' : ''}`}
                />
              )}
              {(i % every === (last % every) || i === last) && (
                <text x={center(i)} y={height - 8} textAnchor="middle" className="fin-tick">
                  {c.label}
                </text>
              )}
            </g>
          ))}

          {/* Só a última coluna leva o valor escrito; as outras aparecem ao tocar e na tabela. */}
          {last >= 0 && active === null && (
            <text
              x={Math.min(center(last) + 40, width - 2)}
              y={y(columns[last].value) + (columns[last].value >= 0 ? -7 : 16)}
              textAnchor="end"
              className="fin-value"
            >
              {formatMoney(columns[last].value, { sign: !plain })}
            </text>
          )}
        </svg>
      )}
      {shown && active !== null && <Tip x={center(active)} width={width} title={shown.title} rows={shown.rows} />}
    </div>
  );
}

// ---------- Linha (saldo projetado da conta) ----------

interface BalanceChartProps {
  points: { date: string; balance: number }[];
  events: CashEvent[];
  lowest: { date: string; balance: number };
  height?: number;
}

/** Saldo da conta dia a dia, de hoje até o fim da projeção. */
export function BalanceChart({ points, events, lowest, height = 230 }: BalanceChartProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  if (!points.length) return null;

  const balances = points.map((p) => p.balance);
  const ticks = ticksFor(Math.min(0, ...balances), Math.max(0, ...balances));
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const compact = Math.max(Math.abs(lo), Math.abs(hi)) >= 1_000_000;

  const plotW = Math.max(width - MARGIN.left - MARGIN.right, 10);
  const plotH = height - MARGIN.top - MARGIN.bottom;
  const bottom = MARGIN.top + plotH;
  const x = (i: number) => MARGIN.left + (points.length > 1 ? (i / (points.length - 1)) * plotW : 0);
  const y = (v: number) => MARGIN.top + ((hi - v) / (hi - lo)) * plotH;

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z`;

  // No eixo, o começo de cada mês.
  const monthStarts = points
    .map((p, i) => ({ i, date: p.date }))
    .filter((p) => p.date.endsWith('-01') && x(p.i) - MARGIN.left > 58 && width - MARGIN.right - x(p.i) > 14);

  const lowestAt = points.findIndex((p) => p.date === lowest.date);
  const lowX = x(Math.max(lowestAt, 0));
  const lowY = y(lowest.balance);
  const showLowest = lowestAt > 0;

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - box.left) / Math.max(box.width, 1);
    setActive(Math.min(points.length - 1, Math.max(0, Math.round(ratio * (points.length - 1)))));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const move: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 };
    if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(points.length - 1);
    else if (e.key === 'Escape') setActive(null);
    else if (e.key in move) {
      setActive((a) => Math.min(points.length - 1, Math.max(0, (a ?? 0) + move[e.key])));
    } else return;
    e.preventDefault();
  };

  const shown = active !== null ? points[active] : null;
  const rows: TipRow[] = shown
    ? [
        { label: 'saldo previsto', value: shown.balance, strong: true },
        ...events
          .filter((ev) => ev.date === shown.date)
          .map((ev) => ({ label: ev.label, value: ev.amount, sign: true })),
      ]
    : [];

  return (
    <div className="fin-chart" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          tabIndex={0}
          aria-label={`Saldo previsto da conta, dia a dia, de ${dayMonth(points[0].date)} a ${dayMonth(
            points[points.length - 1].date,
          )}. Menor saldo: ${formatMoney(lowest.balance)} em ${dayMonth(lowest.date)}. Use as setas para percorrer os dias.`}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          {/* Abaixo de zero, um fundo leve marca a zona de saldo negativo. */}
          {lo < 0 && <rect x={MARGIN.left} y={y(0)} width={plotW} height={bottom - y(0)} className="fin-below" />}
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(t)}
                y2={y(t)}
                className={t === 0 ? 'fin-axis' : 'fin-gridline'}
              />
              <text x={MARGIN.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fin-tick">
                {tickLabel(t, compact)}
              </text>
            </g>
          ))}
          <text x={MARGIN.left} y={height - 8} textAnchor="start" className="fin-tick">
            {dayMonth(points[0].date)}
          </text>
          {monthStarts.map((m) => (
            <text key={m.date} x={x(m.i)} y={height - 8} textAnchor="middle" className="fin-tick">
              {monthName(m.date.slice(0, 7)).slice(0, 3)}
            </text>
          ))}

          <path d={area} className="fin-area" />
          <path d={line} className="fin-path" />

          {showLowest && active === null && (
            <g>
              <circle cx={lowX} cy={lowY} r={5} className="fin-dot" />
              <text
                x={lowX + (lowX > width / 2 ? -9 : 9)}
                y={lowY + (lowY + 24 < bottom ? 18 : -10)}
                textAnchor={lowX > width / 2 ? 'end' : 'start'}
                className="fin-value"
              >
                {`menor saldo: ${formatMoney(lowest.balance)}`}
              </text>
            </g>
          )}

          {active !== null && shown && (
            <g>
              <line x1={x(active)} x2={x(active)} y1={MARGIN.top} y2={bottom} className="fin-cross" />
              <circle cx={x(active)} cy={y(shown.balance)} r={5} className="fin-dot" />
            </g>
          )}
          {/* O dedo ou o mouse só precisam mirar o dia: a linha vertical encontra o saldo. */}
          <rect
            x={MARGIN.left}
            y={MARGIN.top}
            width={plotW}
            height={plotH}
            fill="transparent"
            className="fin-hit"
            onPointerMove={pick}
            onPointerDown={pick}
            onPointerLeave={() => setActive(null)}
          />
        </svg>
      )}
      {shown && active !== null && (
        <Tip x={x(active)} width={width} title={`${dayMonth(shown.date)}/${shown.date.slice(0, 4)}`} rows={rows} />
      )}
    </div>
  );
}

// ---------- Barras deitadas (gasto por categoria) ----------

export interface BarRow {
  key: string;
  name: string;
  value: number;
  /** Texto ao lado do valor ("32%"). */
  share?: string;
  /** Linha pequena embaixo do nome. */
  detail?: string;
  /** Valor de comparação, marcado com um traço sobre a barra (a média dos meses anteriores). */
  reference?: number | null;
}

/**
 * Lista ordenada, uma barra por linha, todas na mesma cor: o comprimento é o valor. O nome e o
 * valor ficam escritos em cada linha, então a lista já é a própria tabela.
 */
export function BarList({ rows, referenceLabel }: { rows: BarRow[]; referenceLabel?: string }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.reference ?? 0)));
  const width = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  return (
    <ul className="fin-bars">
      {rows.map((r) => (
        <li key={r.key}>
          <span className="fin-bars-name">{r.name}</span>
          <span className="fin-bars-value">
            {formatMoney(r.value)}
            {r.share && <small>{r.share}</small>}
          </span>
          <span className="fin-bars-track" aria-hidden="true">
            {r.value > 0 && <span className="fin-bars-fill" style={{ width: width(r.value) }} />}
            {r.reference != null && r.reference > 0 && (
              <span className="fin-bars-mark" style={{ left: width(r.reference) }} />
            )}
          </span>
          {(r.detail || (r.reference != null && referenceLabel)) && (
            <small className="fin-bars-detail">
              {r.reference != null && referenceLabel ? `${referenceLabel} ${formatMoney(r.reference)}` : ''}
              {r.reference != null && referenceLabel && r.detail ? ' · ' : ''}
              {r.detail}
            </small>
          )}
        </li>
      ))}
    </ul>
  );
}

// ---------- Progresso (quanto de uma meta já foi guardado) ----------

/** Quanto já foi alcançado de um alvo. Sempre com o texto ao lado. */
export function Progress({ value, target, label }: { value: number; target: number; label: string }) {
  const percent = target > 0 ? Math.max(0, Math.min(100, Math.floor((value / target) * 100))) : 0;
  return (
    <div
      className={percent >= 100 ? 'fin-meter done' : 'fin-meter'}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${percent}%`}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

// ---------- Medidor (quanto do livre já foi usado) ----------

interface MeterProps {
  used: number;
  limit: number;
  label: string;
}

/** Uma proporção contra um limite. A cor do preenchimento acompanha a gravidade, sempre com o texto ao lado. */
export function Meter({ used, limit, label }: MeterProps) {
  const ratio = limit > 0 ? used / limit : used > 0 ? 2 : 0;
  const level = ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok';
  const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  return (
    <div
      className={`fin-meter ${level}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${Math.round(ratio * 100)}%`}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}
