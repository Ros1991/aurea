// Gera os ícones PNG do app a partir do desenho em SVG.
// Só precisa rodar de novo se o ícone mudar:
//   npm install --no-save sharp
//   node scripts/make-icons.mjs
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const OUT = 'web/public/icons';

// "inset" encolhe o desenho da letra: ícones "maskable" são recortados pelo Android,
// então o conteúdo precisa ficar na área central.
function svg({ rounded, inset }) {
  const scale = 1 - inset * 2;
  const offset = 512 * inset;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <defs>
      <linearGradient id="ouro" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#C9A24D"/>
        <stop offset="1" stop-color="#8A6A24"/>
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="url(#ouro)"/>
    <g transform="translate(${offset} ${offset}) scale(${scale})" fill="none" stroke="#FFFAF0"
       stroke-width="34" stroke-linecap="round" stroke-linejoin="round">
      <path d="M158 372 L256 164 L354 372"/>
      <path d="M200 300 H312"/>
      <path d="M262 118 L300 84"/>
    </g>
  </svg>`;
}

const icons = [
  { file: 'icon-192.png', size: 192, rounded: true, inset: 0 },
  { file: 'icon-512.png', size: 512, rounded: true, inset: 0 },
  { file: 'icon-maskable-512.png', size: 512, rounded: false, inset: 0.1 },
  // O iPhone arredonda os cantos sozinho e não aceita transparência.
  { file: 'apple-touch-icon.png', size: 180, rounded: false, inset: 0.04 },
];

await mkdir(OUT, { recursive: true });
for (const icon of icons) {
  await sharp(Buffer.from(svg(icon)), { density: 300 })
    .resize(icon.size, icon.size)
    .png()
    .toFile(`${OUT}/${icon.file}`);
  console.log(`gerado ${OUT}/${icon.file}`);
}
