// Gera os ícones do app (os PNG e o icon.svg) a partir do desenho em SVG.
// Só precisa rodar de novo se o ícone mudar:
//   npm install --no-save sharp
//   node scripts/make-icons.mjs
// Os estudos do desenho (outras cores, selo de uma cor só) ficam em design/icone.
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const OUT = 'web/public/icons';

const MARINHO = '#272052';
const DOURADO = '#D9A441';
const CREME = '#FAF0DC';

// O desenho: um "A" dourado sobre azul-marinho, cortado por um traço de caneta, com um brilho ao lado.
// "inset" encolhe o desenho: ícones "maskable" são recortados pelo Android,
// então o conteúdo precisa ficar na área central.
function svg({ rounded, inset }) {
  const scale = 1 - inset * 2;
  const offset = 512 * inset;
  const traco = 'M110 332 C190 298 300 296 422 232 C324 328 200 350 110 332 Z';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="${MARINHO}"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})">
    <path d="M150 388 L256 128 L362 388" fill="none" stroke="${DOURADO}" stroke-width="54" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${traco}" fill="none" stroke="${MARINHO}" stroke-width="12" stroke-linejoin="round"/>
    <path d="${traco}" fill="${DOURADO}"/>
    <path transform="translate(388 142)" d="M0 -34 C4 -10 10 -4 34 0 C10 4 4 10 0 34 C-4 10 -10 4 -34 0 C-10 -4 -4 -10 0 -34 Z" fill="${CREME}"/>
  </g>
</svg>
`;
}

const icons = [
  { file: 'icon-192.png', size: 192, rounded: true, inset: 0 },
  { file: 'icon-512.png', size: 512, rounded: true, inset: 0 },
  { file: 'icon-maskable-512.png', size: 512, rounded: false, inset: 0.1 },
  // O iPhone arredonda os cantos sozinho e não aceita transparência.
  { file: 'apple-touch-icon.png', size: 180, rounded: false, inset: 0.04 },
];

await mkdir(OUT, { recursive: true });

// O mesmo desenho em SVG: é o ícone da aba do navegador e o logo dentro do app.
await writeFile(`${OUT}/icon.svg`, svg({ rounded: true, inset: 0 }));
console.log(`gerado ${OUT}/icon.svg`);

for (const icon of icons) {
  await sharp(Buffer.from(svg(icon)), { density: 300 })
    .resize(icon.size, icon.size)
    .png()
    .toFile(`${OUT}/${icon.file}`);
  console.log(`gerado ${OUT}/${icon.file}`);
}
