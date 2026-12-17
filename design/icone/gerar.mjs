// Gera o ícone do app Áurea em SVG (três variações de cor) e uma folha de conferência.
// Uso: node design/icone/gerar.mjs design/icone
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('uso: node gerar.mjs <pasta de saída>');
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const variants = {
  marinho: { label: 'Marinho e dourado', bg: '#272052', mark: '#D9A441', spark: '#FAF0DC' },
  dourado: { label: 'Dourado e creme', bg: '#B38B3B', mark: '#FFFAF0', spark: '#FFFAF0' },
  creme: { label: 'Creme e dourado', bg: '#FAF6EF', mark: '#8A6A24', spark: '#B8923F' },
};

// A marca: um "A" cuja barra é uma faixa em movimento, mais um brilho de quatro pontas.
// "outline" contorna a faixa com a cor do fundo, para ela passar na frente das pernas do A.
const mark = ({ bg, mark: color, spark }, outline = true) =>
  `<path d="M150 388 L256 128 L362 388" fill="none" stroke="${color}" stroke-width="54" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="M110 332 C190 298 300 296 422 232 C324 328 200 350 110 332 Z" fill="${color}"` +
  (outline ? ` stroke="${bg}" stroke-width="12" stroke-linejoin="round" paint-order="stroke"` : '') +
  `/>` +
  `<path transform="translate(388 142)" d="M0 -34 C4 -10 10 -4 34 0 C10 4 4 10 0 34 C-4 10 -10 4 -34 0 C-10 -4 -4 -10 0 -34 Z" fill="${spark}"/>`;

// "inset" encolhe a marca: o Android recorta os ícones "maskable", então o desenho fica na área central.
const icon = (v, { rounded = true, inset = 0 } = {}) => {
  const scale = 1 - inset * 2;
  const offset = 512 * inset;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Áurea">` +
    `<rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="${v.bg}"/>` +
    `<g transform="translate(${offset} ${offset}) scale(${scale})">${mark(v)}</g></svg>\n`
  );
};

const files = {};
for (const [key, v] of Object.entries(variants)) {
  files[`icone-${key}.svg`] = icon(v);
  files[`icone-${key}-quadrado.svg`] = icon(v, { rounded: false, inset: 0.04 });
  files[`icone-${key}-maskable.svg`] = icon(v, { rounded: false, inset: 0.1 });
}
// Selo de uma cor só, para a barra de notificações do Android.
files['selo.svg'] =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="102 93 330 330" role="img" aria-label="Áurea">` +
  `${mark({ bg: 'none', mark: '#FFFFFF', spark: '#FFFFFF' }, false)}</svg>\n`;

for (const [name, content] of Object.entries(files)) writeFileSync(join(out, name), content, 'utf8');

// ---------- folha de conferência ----------
const box = (name, size, radius) =>
  `<div style="width:${size}px;height:${size}px;border-radius:${radius};overflow:hidden;flex:none">${files[name]}</div>`;
const column = (key, v) => `
<div style="flex:1;min-width:0">
  <h2 style="font:600 15px system-ui;margin:0 0 14px;color:#2a2420">${v.label}</h2>
  ${box(`icone-${key}.svg`, 168, '0')}
  <div style="margin-top:16px;padding:18px;border-radius:18px;background:#3d5a6c;display:flex;gap:22px;align-items:flex-start">
    <figure style="margin:0;text-align:center">${box(`icone-${key}-quadrado.svg`, 60, '22.5%')}
      <figcaption style="font:12px system-ui;color:#fff;margin-top:5px">Áurea</figcaption></figure>
    <figure style="margin:0;text-align:center">${box(`icone-${key}-maskable.svg`, 56, '50%')}
      <figcaption style="font:12px system-ui;color:#fff;margin-top:7px">Áurea</figcaption></figure>
    ${box(`icone-${key}-quadrado.svg`, 40, '22.5%')}
    ${box(`icone-${key}.svg`, 32, '0')}
    ${box(`icone-${key}.svg`, 16, '0')}
  </div>
  <div style="margin-top:16px;padding:14px 16px;border-radius:14px;background:#faf6ef;border:1px solid #e8dfd1;display:flex;gap:12px;align-items:center">
    ${box(`icone-${key}.svg`, 40, '0')}
    <span style="font:600 24px 'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;color:#2a2420">Áurea</span>
  </div>
</div>`;

const sheet = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ícone do Áurea - folha de conferência</title>
<style>body{margin:0;padding:28px 32px;background:#fff;font-family:system-ui}svg{display:block;width:100%;height:100%}</style></head><body>
<div style="display:flex;gap:36px">${Object.entries(variants).map(([k, v]) => column(k, v)).join('')}</div>
<div style="margin-top:22px;display:flex;gap:14px;align-items:center">
  <div style="width:64px;height:64px;background:#1f1f1f;border-radius:12px;padding:10px;box-sizing:border-box">${files['selo.svg']}</div>
  <div style="width:24px;height:24px;background:#1f1f1f;border-radius:6px;padding:3px;box-sizing:border-box">${files['selo.svg']}</div>
  <span style="font:13px system-ui;color:#74685c">Selo de uma cor, para a barra de notificações</span>
</div>
</body></html>
`;
writeFileSync(join(out, 'conferencia.html'), sheet, 'utf8');
console.log(`ok: ${Object.keys(files).length} SVGs + conferencia.html em ${out}`);
