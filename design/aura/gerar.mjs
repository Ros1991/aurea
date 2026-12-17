// Gera os SVGs da Áurea (bonequinha do chat) a partir de uma base única.
// Uso: node gerar.mjs <pasta de saída>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('uso: node gerar.mjs <pasta de saída>');
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const c = {
  hair: '#272052',
  hairLight: '#4A3F86',
  lapel: '#3A3170',
  skin: '#F6CFAE',
  skinShade: '#E9B48C',
  nose: '#DFA07C',
  blush: '#F2A29A',
  mouth: '#B5524A',
  gold: '#D9A441',
  cream: '#FAF0DC',
  white: '#FFFFFF',
};

const line = (d, w = 2, color = c.hair) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const star = (x, y, s = 1) =>
  `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -8 L2.2 -2.2 L8 0 L2.2 2.2 L0 8 L-2.2 2.2 L-8 0 L-2.2 -2.2 Z" fill="${c.gold}"/>`;
const dot = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c.gold}"/>`;

// ---------- partes fixas ----------
const bg = `<circle r="80" fill="${c.cream}"/>`;
const ring = `<circle r="80" fill="none" stroke="${c.gold}" stroke-width="3"/>`;

const hairBack =
  `<circle cx="0" cy="-58" r="17" fill="${c.hair}"/>` +
  line('M-8 -62 C-4 -70 8 -68 8 -60 C8 -55 1 -54 0 -58', 1.8, c.hairLight) +
  `<ellipse cx="0" cy="-14" rx="41" ry="37" fill="${c.hair}"/>`;

const collar =
  `<path d="M-16 38 L0 62 L16 38 Z" fill="${c.white}"/>` +
  `<path d="M-16 38 L0 62 L-8 70 L-27 44 Z" fill="${c.lapel}"/>` +
  `<path d="M16 38 L0 62 L8 70 L27 44 Z" fill="${c.lapel}"/>` +
  `<path d="M-10 20 L-10 38 Q0 48 10 38 L10 20 Z" fill="${c.skinShade}"/>` +
  line('M-16 38 L0 62 L16 38', 1.6, c.gold);

const torsoWide =
  `<path d="M-76 120 C-76 60 -44 45 -16 38 L0 62 L16 38 C44 45 76 60 76 120 Z" fill="${c.hair}"/>` +
  collar +
  star(32, 64, 0.55);

const headFront =
  `<circle cx="-37" cy="0" r="6" fill="${c.skin}"/>` +
  `<circle cx="37" cy="0" r="6" fill="${c.skin}"/>` +
  `<path d="M-36 -8 C-36 -34 -20 -44 0 -44 C20 -44 36 -34 36 -8 C36 14 22 32 0 32 C-22 32 -36 14 -36 -8 Z" fill="${c.skin}"/>` +
  `<path d="M-39 -12 C-40 -3 -38 4 -35 9 C-34 2 -33 -6 -31 -14 Z" fill="${c.hair}"/>` +
  `<path d="M39 -12 C40 -3 38 4 35 9 C34 2 33 -6 31 -14 Z" fill="${c.hair}"/>` +
  `<path d="M-38 -8 C-42 -36 -20 -48 0 -47 C22 -47 42 -34 38 -6 C34 -18 26 -27 12 -31 C2 -20 -22 -18 -38 -8 Z" fill="${c.hair}"/>` +
  line('M-4 -41 Q10 -43 22 -35', 2, c.hairLight) +
  `<circle cx="-23" cy="13" r="6" fill="${c.blush}" opacity="0.5"/>` +
  `<circle cx="23" cy="13" r="6" fill="${c.blush}" opacity="0.5"/>` +
  line('M-1.5 10 Q0 11.5 1.5 10', 1.5, c.nose) +
  `<circle cx="-38" cy="11" r="3.5" fill="${c.gold}"/>` +
  `<circle cx="38" cy="11" r="3.5" fill="${c.gold}"/>` +
  line('M-13 -48 Q0 -42 13 -48', 3.5, c.gold);

// ---------- rosto ----------
const eye = (x, y = 2, ry = 6) =>
  `<ellipse cx="${x}" cy="${y}" rx="4.2" ry="${ry}" fill="${c.hair}"/>` +
  `<circle cx="${x + 1.6}" cy="${y - 2.2}" r="1.6" fill="${c.white}"/>` +
  `<circle cx="${x - 1.4}" cy="${y + 2.4}" r="0.8" fill="${c.white}"/>`;
const lashAt = (x, y, side) => line(`M${x + side * 3.6} ${y - 3.2} L${x + side * 7} ${y - 6}`, 1.6);
const smile = (d) => line(d, 2.4, c.mouth);

const expressions = {
  sorrindo: {
    label: 'Sorrindo',
    face:
      line('M-21 -9 Q-15 -12 -9 -9') + line('M9 -9 Q15 -12 21 -9') +
      eye(-15) + eye(15) + lashAt(-15, 2, -1) + lashAt(15, 2, 1) +
      smile('M-8 17 Q0 24 8 17'),
    extra: '',
  },
  comemorando: {
    label: 'Comemorando',
    face:
      line('M-21 -10 Q-15 -13 -9 -10') + line('M9 -10 Q15 -14 21 -10') +
      line('M-21 4 Q-15 -4 -9 4', 2.6) + line('M9 4 Q15 -4 21 4', 2.6) +
      line('M-21 4 L-24 3', 1.6) + line('M21 4 L24 3', 1.6) +
      `<path d="M-9 15 Q0 29 9 15 Z" fill="${c.mouth}" stroke="${c.mouth}" stroke-width="2" stroke-linejoin="round"/>`,
    extra: star(62, -58, 1.5) + star(-64, -52, 1) + dot(80, -34, 3) + dot(-78, -30, 2.5),
  },
  pensando: {
    label: 'Pensando',
    face:
      line('M-21 -9 Q-15 -11 -9 -9') + line('M9 -13 Q15 -17 21 -12') +
      eye(-13, -1) + eye(17, -1) + lashAt(-13, -1, -1) + lashAt(17, -1, 1) +
      smile('M-4 19 Q1 18.5 6 16.5'),
    extra: dot(50, -46, 3.5) + dot(62, -58, 5) + dot(77, -71, 7),
  },
  atenta: {
    label: 'Atenta',
    face:
      line('M-21 -11 Q-15 -14 -9 -11') + line('M9 -12 Q15 -16 21 -12') +
      eye(-15, 2, 7) + eye(15, 2, 7) + lashAt(-15, 1.2, -1) + lashAt(15, 1.2, 1) +
      `<ellipse cx="0" cy="19" rx="3.5" ry="4.5" fill="${c.mouth}"/>`,
    extra:
      `<g transform="translate(58 -58)"><circle r="14" fill="${c.gold}" stroke="${c.cream}" stroke-width="2"/>` +
      `<rect x="-2" y="-8" width="4" height="10" rx="2" fill="${c.hair}"/><circle cx="0" cy="6" r="2.2" fill="${c.hair}"/></g>`,
  },
  'boa-noite': {
    label: 'Boa noite',
    face:
      line('M-21 -8 Q-15 -10 -9 -8') + line('M9 -8 Q15 -10 21 -8') +
      line('M-21 1 Q-15 7 -9 1', 2.6) + line('M9 1 Q15 7 21 1', 2.6) +
      line('M-21 1 L-24 2.4', 1.6) + line('M21 1 L24 2.4', 1.6) +
      smile('M-5 18 Q0 22 5 18'),
    extra:
      `<path transform="translate(58 -58)" d="M6 -13 A14.3 14.3 0 1 0 13 6 A11 11 0 0 1 6 -13 Z" fill="${c.gold}"/>` +
      dot(82, -40, 2.5) + dot(40, -78, 2),
  },
  piscando: {
    label: 'Piscando',
    face:
      line('M-21 -9 Q-15 -12 -9 -9') + line('M9 -10 Q15 -13 21 -10') +
      eye(-15) + lashAt(-15, 2, -1) +
      line('M9 4 Q15 -3 21 4', 2.6) + line('M21 4 L24 3', 1.6) +
      smile('M-9 16 Q0 26 9 16'),
    extra:
      `<g transform="translate(60 -58)"><polygon points="-16,2 16,-12 4,12 0,3" fill="${c.gold}"/>` +
      `<path d="M0 3 L16 -12" fill="none" stroke="${c.hair}" stroke-width="1"/></g>`,
  },
};

// ---------- montagem ----------
const wrap = (title, inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-96 -96 192 192" role="img" aria-label="${title}">` +
  `<title>${title}</title><defs><clipPath id="aura-disc"><circle r="80"/></clipPath></defs>${inner}</svg>\n`;

const avatar = (key, withExtra = true) => {
  const e = expressions[key];
  return wrap(
    `Áurea ${e.label.toLowerCase()}`,
    `<g clip-path="url(#aura-disc)">${bg}${hairBack}${torsoWide}${headFront}${e.face}</g>${ring}${withExtra ? e.extra : ''}`,
  );
};

// pose de boas-vindas: mais corpo aparecendo e um braço acenando
const torsoSlim =
  `<path d="M-50 130 C-55 86 -50 50 -16 38 L0 62 L16 38 C50 50 55 86 50 130 Z" fill="${c.hair}"/>` +
  line('M-35 80 C-37 96 -37 112 -36 130', 1.8, c.lapel) +
  collar;
const finger = (x, y) => line(`M84 2 L${x} ${y}`, 5.4, c.skin);
const wavingArm =
  `<path d="M36 56 L68 66 L82 12" fill="none" stroke="${c.hair}" stroke-width="18" stroke-linejoin="round"/>` +
  `<path d="M80.75 16.84 L82 12" fill="none" stroke="${c.white}" stroke-width="18"/>` +
  finger(78.1, -10.7) + finger(82.1, -11.9) + finger(86.2, -11.8) + finger(90.1, -10.6) + finger(72.7, -2.1) +
  `<circle cx="84" cy="2.5" r="9" fill="${c.skin}"/>` +
  line('M98 -10 Q102 -2 100 8', 2.4, c.gold) +
  line('M105 -15 Q111 -2 107 11', 2.4, c.gold);
const welcome = wrap(
  'Áurea acenando',
  `<g clip-path="url(#aura-disc)">${bg}<g transform="translate(-16 2) scale(0.78)">` +
  `${hairBack}${torsoSlim}${headFront}${expressions.comemorando.face}${wavingArm}</g></g>${ring}`,
);

const files = {};
for (const key of Object.keys(expressions)) files[`aura-${key}.svg`] = avatar(key);
files['aura-avatar.svg'] = avatar('sorrindo', false);
files['aura-boas-vindas.svg'] = welcome;
for (const [name, content] of Object.entries(files)) writeFileSync(join(out, name), content, 'utf8');

// ---------- folha de conferência ----------
const cell = (name, size, label, color) =>
  `<figure style="margin:0;text-align:center"><div style="width:${size}px;height:${size}px">${files[name]}</div>` +
  (label ? `<figcaption style="font:13px system-ui;color:${color};margin-top:6px">${label}</figcaption>` : '') +
  `</figure>`;
const keys = Object.keys(expressions);
const row = (size, color, labels = true) =>
  `<div style="display:flex;gap:${Math.max(10, size / 6)}px;align-items:flex-end;flex-wrap:wrap">` +
  keys.map((k) => cell(`aura-${k}.svg`, size, labels ? expressions[k].label : '', color)).join('') +
  `</div>`;
const bubble = (bgColor, textColor, bubbleColor) =>
  `<div style="display:flex;gap:10px;align-items:flex-end;margin-top:18px">` +
  `<div style="width:40px;height:40px">${files['aura-avatar.svg']}</div>` +
  `<div style="background:${bubbleColor};color:${textColor};font:15px system-ui;padding:10px 14px;border-radius:16px 16px 16px 4px">Bom dia! Hoje você tem 3 tarefas.</div></div>`;

const preview = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Áurea - folha de conferência</title>
<style>body{margin:0;font-family:system-ui}section{padding:28px 32px}svg{display:block;width:100%;height:100%}</style></head><body>
<section style="background:#12122B">
  <div style="display:flex;gap:32px;align-items:center">
    <div style="width:260px;height:260px;flex:none">${files['aura-boas-vindas.svg']}</div>
    <div>${row(124, '#FAF0DC')}</div>
  </div>
  <div style="margin-top:22px">${row(40, '#FAF0DC', false)}</div>
  <div style="margin-top:12px">${row(24, '#FAF0DC', false)}</div>
  ${bubble('#12122B', '#FAF0DC', '#26264D')}
</section>
<section style="background:#FFFFFF">
  ${row(96, '#272052')}
  <div style="margin-top:18px">${row(40, '#272052', false)}</div>
  ${bubble('#FFFFFF', '#272052', '#F1EEF9')}
</section>
</body></html>
`;
writeFileSync(join(out, 'conferencia.html'), preview, 'utf8');
console.log(`ok: ${Object.keys(files).length} SVGs + conferencia.html em ${out}`);
