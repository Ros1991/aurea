// Gera as ilustrações do passo a passo "como instalar a Áurea no iPhone".
//   node design/instalar/gerar.mjs
// Cada passo é um SVG solto (360 x 280), no mesmo estilo do ícone e da Áurea.
// Os nomes dos botões seguem o Manual de Uso do iPhone em português (iOS 26 e 27).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));

const C = {
  painel: '#F3E9D0',
  marinho: '#272052',
  marinho2: '#3A3170',
  dourado: '#D9A441',
  creme: '#FAF0DC',
  tinta: '#2A2420',
  suave: '#74685C',
  linha: '#E8DFD1',
  linha2: '#D6CAB8',
  branco: '#FFFFFF',
  tela: '#FAF6EF',
  grupo: '#F7F2E8',
  botao: '#EFE8DA',
  pele: '#F6CFAE',
  verde: '#2E7D5B',
};
const SANS = "-apple-system, system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif";

const W = 360;
const H = 280;
// O telefone aparece cortado: só a parte de baixo cabe no painel, para o texto ficar legível.
const TEL = { x: 49, y: -120, w: 262, h: 382, r: 44 };
const TELA = { x: 56, y: -113, w: 248, h: 368, r: 37 };

// ---------- peças ----------

function texto(x, y, s, { size = 12, weight = 400, fill = C.tinta, anchor = 'start', family = SANS } = {}) {
  return `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${s}</text>`;
}

const TRACO = 'M110 332 C190 298 300 296 422 232 C324 328 200 350 110 332 Z';
function iconeAurea(x, y, lado) {
  return `<g transform="translate(${x} ${y}) scale(${lado / 512})"><rect width="512" height="512" rx="112" fill="${C.marinho}"/><path d="M150 388 L256 128 L362 388" fill="none" stroke="${C.dourado}" stroke-width="54" stroke-linecap="round" stroke-linejoin="round"/><path d="${TRACO}" fill="none" stroke="${C.marinho}" stroke-width="12" stroke-linejoin="round"/><path d="${TRACO}" fill="${C.dourado}"/><path transform="translate(388 142)" d="M0 -34 C4 -10 10 -4 34 0 C10 4 4 10 0 34 C-4 10 -10 4 -34 0 C-10 -4 -4 -10 0 -34 Z" fill="${C.creme}"/></g>`;
}

// Os três sinais do iPhone que aparecem no caminho, desenhados numa caixa de 24 x 24.
const glifoCompartilhar = (cor, sw = 2) =>
  `<g fill="none" stroke="${cor}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 9.5 H7 A2 2 0 0 0 5 11.5 V19 A2 2 0 0 0 7 21 H17 A2 2 0 0 0 19 19 V11.5 A2 2 0 0 0 17 9.5 H15.5"/><path d="M12 14.5 V3.2"/><path d="M8.2 6.6 L12 2.8 L15.8 6.6"/></g>`;
const glifoAdicionar = (cor, sw = 2) =>
  `<g fill="none" stroke="${cor}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><path d="M12 8 V16 M8 12 H16"/></g>`;
const glifoMais = (cor) =>
  `<g fill="${cor}"><circle cx="5.5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.5" cy="12" r="1.9"/></g>`;

// Destaque dourado em volta do que a pessoa precisa tocar.
const anelCirculo = (cx, cy, r) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.dourado}" stroke-opacity=".3" stroke-width="11"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.dourado}" stroke-width="3"/>`;
const anelRet = (x, y, w, h, r) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="${C.dourado}" stroke-opacity=".3" stroke-width="11"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="${C.dourado}" stroke-width="3"/>`;

// Bolinha numerada, para quando o passo tem dois toques.
const numero = (cx, cy, n) =>
  `<circle cx="${cx}" cy="${cy}" r="10.5" fill="${C.marinho}" stroke="${C.creme}" stroke-width="2"/>` +
  texto(cx, cy + 4.3, n, { size: 12, weight: 700, fill: C.dourado, anchor: 'middle' });

// Mãozinha apontando: a ponta do dedo fica em (x, y) e a mão vem de baixo, pela direita.
function dedo(x, y, giro = -28, k = 1) {
  const formas = (attrs) =>
    `<rect x="-6.5" y="0" width="13" height="36" rx="6.5" ${attrs}/><rect x="-8" y="22" width="30" height="27" rx="10" ${attrs}/><rect x="-16" y="27" width="13" height="19" rx="6.5" transform="rotate(-24 -9 36)" ${attrs}/>`;
  return `<g transform="translate(${x} ${y}) rotate(${giro}) scale(${k})"><rect x="-5" y="44" width="26" height="18" rx="4" fill="${C.marinho2}" stroke="${C.marinho}" stroke-width="2.2"/><path d="M-4 50 H20" stroke="${C.dourado}" stroke-width="1.8"/>${formas(`fill="${C.marinho}" stroke="${C.marinho}" stroke-width="4.4" stroke-linejoin="round"`)}${formas(`fill="${C.pele}"`)}<path d="M7 25 V32 M14 25 V31" fill="none" stroke="#DFA07C" stroke-width="1.6" stroke-linecap="round"/></g>`;
}

function telefone(id, conteudo) {
  return `<rect x="${TEL.x}" y="${TEL.y}" width="${TEL.w}" height="${TEL.h}" rx="${TEL.r}" fill="${C.marinho}"/><clipPath id="${id}-tela"><rect x="${TELA.x}" y="${TELA.y}" width="${TELA.w}" height="${TELA.h}" rx="${TELA.r}"/></clipPath><g clip-path="url(#${id}-tela)">${conteudo}<rect x="138" y="245" width="84" height="4" rx="2" fill="${C.tinta}" opacity=".3"/></g>`;
}

function painel(id, titulo, dentro, porCima = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${titulo}"><title>${titulo}</title><defs><clipPath id="${id}-painel"><rect width="${W}" height="${H}" rx="24"/></clipPath></defs><g clip-path="url(#${id}-painel)"><rect width="${W}" height="${H}" fill="${C.painel}"/>${dentro}${porCima}</g></svg>\n`;
}

// ---------- telas ----------

const fundoTela = (cor) => `<rect x="${TELA.x}" y="${TELA.y}" width="${TELA.w}" height="${TELA.h}" fill="${cor}"/>`;
const escurecer = (quanto) => `<rect x="${TELA.x}" y="${TELA.y}" width="${TELA.w}" height="${TELA.h}" fill="${C.tinta}" opacity="${quanto}"/>`;

// A tela de entrada do site, resumida.
function paginaLogin(y) {
  return `${fundoTela(C.tela)}<rect x="86" y="${y}" width="188" height="126" rx="16" fill="${C.branco}" stroke="${C.linha}"/>${iconeAurea(161, y + 12, 38)}${texto(180, y + 76, 'Áurea', { size: 20, weight: 700, anchor: 'middle', family: SERIF })}<rect x="148" y="${y + 84}" width="64" height="3" rx="1.5" fill="${C.dourado}" opacity=".75"/><rect x="106" y="${y + 95}" width="148" height="22" rx="8" fill="${C.branco}" stroke="${C.linha2}"/><circle cx="123" cy="${y + 106}" r="4.2" fill="none" stroke="${C.suave}" stroke-width="1.6"/><rect x="134" y="${y + 103}" width="94" height="6" rx="3" fill="${C.linha2}"/>`;
}

// A barra do Safari que flutua embaixo: voltar, endereço e o botão "•••".
function barraSafari() {
  return `<circle cx="80" cy="222" r="15" fill="${C.branco}" stroke="${C.linha2}"/><path d="M83 215.5 L76.5 222 L83 228.5" fill="none" stroke="${C.tinta}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><rect x="102" y="206" width="156" height="32" rx="16" fill="${C.branco}" stroke="${C.linha2}"/>${texto(180, 225.8, 'aureasecretaria.com.br', { size: 10.5, anchor: 'middle' })}<circle cx="280" cy="222" r="15" fill="${C.branco}" stroke="${C.linha2}"/><g transform="translate(268 210)">${glifoMais(C.tinta)}</g>`;
}

// A folha branca que sobe por cima da página (menu de compartilhar e tela de confirmação).
function folha() {
  return `${paginaLogin(30)}${barraSafari()}${escurecer(0.32)}<rect x="56" y="18" width="248" height="300" rx="24" fill="${C.branco}"/>`;
}

const xis = (cx, cy) =>
  `<circle cx="${cx}" cy="${cy}" r="11.5" fill="${C.botao}"/><path d="M${cx - 4} ${cy - 4} L${cx + 4} ${cy + 4} M${cx + 4} ${cy - 4} L${cx - 4} ${cy + 4}" fill="none" stroke="${C.suave}" stroke-width="1.8" stroke-linecap="round"/>`;

// ---------- os passos ----------

function passo1() {
  const id = 'instalar-1';
  const bussola = (cx, cy, r) =>
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${C.branco}" stroke="${C.marinho}" stroke-width="2.2"/><path d="M${cx + 6.5} ${cy - 6.5} L${cx + 2.3} ${cy + 2.3} L${cx - 2.3} ${cy - 2.3} Z" fill="${C.dourado}"/><path d="M${cx - 6.5} ${cy + 6.5} L${cx + 2.3} ${cy + 2.3} L${cx - 2.3} ${cy - 2.3} Z" fill="${C.marinho}"/>`;
  const tela = paginaLogin(62) + barraSafari();
  const porCima =
    anelRet(98, 202, 164, 40, 20) +
    `<rect x="14" y="12" width="110" height="40" rx="20" fill="${C.creme}" stroke="${C.dourado}" stroke-width="2"/>` +
    bussola(36, 32, 12.5) +
    texto(57, 37, 'Safari', { size: 14.5, weight: 700 });
  return painel(id, 'Passo 1: abra aureasecretaria.com.br no Safari', telefone(id, tela), porCima);
}

function passo2() {
  const id = 'instalar-2';
  const menu =
    `<rect x="124" y="79" width="172" height="118" rx="16" fill="${C.tinta}" opacity=".14"/>` +
    `<rect x="124" y="76" width="172" height="118" rx="16" fill="${C.branco}" stroke="${C.linha2}"/>` +
    texto(140, 100.3, 'Compartilhar', { size: 12.5, weight: 600 }) +
    `<g transform="translate(264 85.5) scale(.86)">${glifoCompartilhar(C.tinta, 2.1)}</g>` +
    `<path d="M140 115.3 H296 M140 154.6 H296" fill="none" stroke="${C.linha}"/>` +
    `<rect x="140" y="131" width="86" height="7" rx="3.5" fill="${C.linha2}"/><circle cx="274" cy="134.5" r="7.5" fill="none" stroke="${C.linha2}" stroke-width="2"/>` +
    `<rect x="140" y="170.5" width="62" height="7" rx="3.5" fill="${C.linha2}"/><circle cx="274" cy="174" r="7.5" fill="none" stroke="${C.linha2}" stroke-width="2"/>`;
  const tela = paginaLogin(30) + barraSafari() + menu;
  const porCima =
    anelCirculo(280, 222, 20) + numero(302, 244, '1') + anelRet(129, 81, 162, 30, 10) + numero(126, 80, '2');
  return painel(id, 'Passo 2: toque no botão de três pontinhos e depois em Compartilhar', telefone(id, tela), porCima);
}

function passo3() {
  const id = 'instalar-3';
  const linhaFalsa = (y, w) =>
    `<rect x="82" y="${y + 16}" width="${w}" height="8" rx="4" fill="${C.linha2}"/><rect x="266" y="${y + 11}" width="18" height="18" rx="5.5" fill="none" stroke="${C.linha2}" stroke-width="2"/>`;
  const tela =
    folha() +
    `<rect x="162" y="25" width="36" height="4" rx="2" fill="${C.linha2}"/>` +
    iconeAurea(70, 40, 32) +
    texto(112, 54, 'Áurea', { size: 13, weight: 700 }) +
    texto(112, 68, 'aureasecretaria.com.br', { size: 9.5, fill: C.suave }) +
    xis(282, 56) +
    `<rect x="68" y="88" width="224" height="170" rx="14" fill="${C.grupo}"/>` +
    linhaFalsa(88, 92) +
    linhaFalsa(128, 122) +
    `<rect x="68" y="168" width="224" height="40" fill="${C.branco}"/>` +
    texto(82, 192.3, 'Adicionar à Tela de Início', { size: 12, weight: 600 }) +
    `<g transform="translate(264 177) scale(.92)">${glifoAdicionar(C.tinta, 2.1)}</g>` +
    linhaFalsa(208, 78) +
    `<path d="M82 128 H292 M82 168 H292 M82 208 H292" fill="none" stroke="${C.linha}"/>`;
  const porCima =
    anelRet(71, 171, 218, 34, 11) +
    dedo(238, 203) +
    // a seta lembra que é preciso rolar a lista para baixo
    `<path d="M25 108 V160 M16.5 151 L25 160 L33.5 151" fill="none" stroke="${C.dourado}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  return painel(id, 'Passo 3: role a lista e toque em Adicionar à Tela de Início', telefone(id, tela), porCima);
}

function passo4() {
  const id = 'instalar-4';
  const tela =
    folha() +
    xis(81, 46) +
    `<rect x="212" y="32" width="80" height="28" rx="14" fill="${C.marinho}"/>` +
    texto(252, 50.2, 'Adicionar', { size: 12, weight: 700, fill: C.creme, anchor: 'middle' }) +
    `<rect x="68" y="76" width="224" height="72" rx="14" fill="${C.grupo}"/>` +
    iconeAurea(80, 89, 46) +
    texto(138, 109, 'Áurea', { size: 14, weight: 700 }) +
    texto(138, 125, 'aureasecretaria.com.br', { size: 10, fill: C.suave }) +
    `<rect x="68" y="160" width="224" height="46" rx="14" fill="${C.grupo}"/>` +
    texto(82, 187.2, 'Abrir como App da Web', { size: 12 }) +
    `<rect x="242" y="171" width="40" height="24" rx="12" fill="${C.verde}"/><circle cx="270" cy="183" r="10" fill="${C.branco}"/>` +
    `<rect x="82" y="220" width="150" height="6" rx="3" fill="${C.linha}"/><rect x="82" y="232" width="108" height="6" rx="3" fill="${C.linha}"/>`;
  const porCima =
    anelRet(237, 166, 50, 34, 17) + numero(236, 165, '1') + anelRet(208, 28, 88, 36, 18) + numero(207, 27, '2');
  return painel(id, 'Passo 4: deixe Abrir como App da Web ligado e toque em Adicionar', telefone(id, tela), porCima);
}

function passo5() {
  const id = 'instalar-5';
  const cores = ['#C9BBA3', '#A9B4B0', '#D6CAB8', '#C4A9A0', '#B4B9C8', '#CDBE9B', '#A8B8A6', '#BFB3C4', '#D2C3A4', '#AEB9C2', '#C8B3A1', '#B9C2AE'];
  const miolo = [
    (x, y, s) => `<circle cx="${x + s / 2}" cy="${y + s / 2}" r="${s * 0.2}" fill="${C.branco}" opacity=".75"/>`,
    (x, y, s) => `<rect x="${x + s * 0.26}" y="${y + s * 0.34}" width="${s * 0.48}" height="${s * 0.09}" rx="${s * 0.045}" fill="${C.branco}" opacity=".75"/><rect x="${x + s * 0.26}" y="${y + s * 0.55}" width="${s * 0.32}" height="${s * 0.09}" rx="${s * 0.045}" fill="${C.branco}" opacity=".75"/>`,
    (x, y, s) => `<path d="M${x + s * 0.4} ${y + s * 0.31} L${x + s * 0.68} ${y + s * 0.5} L${x + s * 0.4} ${y + s * 0.69} Z" fill="${C.branco}" opacity=".75"/>`,
    (x, y, s) => `<rect x="${x + s * 0.3}" y="${y + s * 0.3}" width="${s * 0.4}" height="${s * 0.4}" rx="${s * 0.1}" fill="none" stroke="${C.branco}" stroke-width="${s * 0.07}" opacity=".75"/>`,
  ];
  const app = (x, y, s, n) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${s * 0.24}" fill="${cores[n % cores.length]}"/>${miolo[n % miolo.length](x, y, s)}`;

  const colunas = [78, 132, 186, 240];
  const linhas = [12, 74, 136];
  let grade = '';
  let n = 0;
  for (const [li, y] of linhas.entries()) {
    for (const [ci, x] of colunas.entries()) {
      if (li === 1 && ci === 2) {
        grade += iconeAurea(x, y, 42) + texto(x + 21, y + 55, 'Áurea', { size: 10.5, weight: 700, anchor: 'middle' });
      } else {
        grade += app(x, y, 42, n) + `<rect x="${x + 8}" y="${y + 48}" width="26" height="4" rx="2" fill="${C.tinta}" opacity=".2"/>`;
      }
      n += 1;
    }
  }
  const doca =
    `<rect x="68" y="200" width="224" height="48" rx="20" fill="${C.branco}" opacity=".6"/>` +
    [84, 136, 188, 240].map((x, i) => app(x, 206, 36, i + 5)).join('');
  const tela =
    `<defs><linearGradient id="${id}-fundo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FBF7EE"/><stop offset="1" stop-color="#E6D8B8"/></linearGradient></defs>` +
    fundoTela(`url(#${id}-fundo)`) +
    grade +
    doca;

  // A Áurea comemorando, como um adesivo no canto.
  const aura = readFileSync(join(AQUI, '..', 'aura', 'aura-comemorando.svg'), 'utf8')
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/<title>[\s\S]*?<\/title>/, '');
  const porCima =
    anelRet(181, 69, 52, 52, 15) +
    dedo(227, 98) +
    `<g transform="translate(316 46) scale(.42)"><circle r="88" fill="${C.painel}"/>${aura}</g>`;
  return painel(id, 'Passo 5: abra a Áurea pelo ícone novo na Tela de Início', telefone(id, tela), porCima);
}

function passo6() {
  const id = 'instalar-6';
  const tarefa = (y, w, feita) =>
    `<rect x="68" y="${y}" width="224" height="34" rx="10" fill="${C.branco}" stroke="${C.linha}"/><rect x="78" y="${y + 9}" width="16" height="16" rx="5" fill="${feita ? C.dourado : 'none'}" stroke="${feita ? C.dourado : C.linha2}" stroke-width="1.8"/><rect x="104" y="${y + 13}" width="${w}" height="8" rx="4" fill="${C.linha2}"/>`;
  const sino = `<g transform="translate(164.4 64.5) scale(1.3)"><path d="M12 2.6 C8.4 2.6 6.3 5.5 6.3 9.3 V13 L4.4 16.6 H19.6 L17.7 13 V9.3 C17.7 5.5 15.6 2.6 12 2.6 Z" fill="${C.dourado}"/><path d="M9.6 18.4 A2.4 2.4 0 0 0 14.4 18.4 Z" fill="${C.dourado}"/></g>`;
  const tela =
    fundoTela(C.tela) +
    iconeAurea(70, 12, 24) +
    texto(102, 30, 'Áurea', { size: 15, weight: 700, family: SERIF }) +
    tarefa(48, 120, true) +
    tarefa(90, 92, true) +
    tarefa(132, 150, false) +
    tarefa(174, 104, false) +
    tarefa(216, 132, false) +
    escurecer(0.4) +
    `<rect x="78" y="50" width="204" height="162" rx="22" fill="${C.branco}"/>` +
    sino +
    texto(180, 118, '“Áurea” Deseja Enviar', { size: 12.5, weight: 700, anchor: 'middle' }) +
    texto(180, 134, 'Notificações', { size: 12.5, weight: 700, anchor: 'middle' }) +
    `<rect x="105" y="145" width="150" height="5" rx="2.5" fill="${C.linha2}"/><rect x="125" y="155" width="110" height="5" rx="2.5" fill="${C.linha2}"/>` +
    `<rect x="90" y="172" width="88" height="28" rx="14" fill="${C.botao}"/>` +
    texto(134, 190.1, 'Não Permitir', { size: 11, anchor: 'middle' }) +
    `<rect x="184" y="172" width="88" height="28" rx="14" fill="${C.marinho}"/>` +
    texto(228, 190.2, 'Permitir', { size: 11.5, weight: 700, fill: C.creme, anchor: 'middle' });
  const porCima = anelRet(180, 168, 96, 36, 18) + dedo(250, 199);
  return painel(id, 'Passo 6: toque em Permitir para receber os lembretes', telefone(id, tela), porCima);
}

// ---------- saída ----------

const passos = [
  {
    arquivo: 'passo-1-safari.svg',
    svg: passo1(),
    titulo: 'Abra o site no Safari',
    texto: 'Entre em aureasecretaria.com.br pelo Safari, o navegador do iPhone.',
  },
  {
    arquivo: 'passo-2-compartilhar.svg',
    svg: passo2(),
    titulo: 'Toque em ••• e depois em Compartilhar',
    texto: 'O botão fica ao lado do endereço. Se o Compartilhar já aparecer na barra, toque direto nele.',
  },
  {
    arquivo: 'passo-3-adicionar.svg',
    svg: passo3(),
    titulo: 'Toque em “Adicionar à Tela de Início”',
    texto: 'Role a lista para baixo até encontrar.',
  },
  {
    arquivo: 'passo-4-confirmar.svg',
    svg: passo4(),
    titulo: 'Confira e toque em Adicionar',
    texto: 'Deixe “Abrir como App da Web” ligado. É ele que faz a Áurea abrir como aplicativo.',
  },
  {
    arquivo: 'passo-5-abrir.svg',
    svg: passo5(),
    titulo: 'Abra a Áurea pela Tela de Início',
    texto: 'Procure o ícone azul com o A dourado. Daqui em diante, entre sempre por ele.',
  },
  {
    arquivo: 'passo-6-notificacoes.svg',
    svg: passo6(),
    titulo: 'Permita as notificações',
    texto: 'É assim que a Áurea avisa dos seus lembretes.',
  },
];

for (const p of passos) {
  writeFileSync(join(AQUI, p.arquivo), p.svg);
  console.log(`gerado ${p.arquivo}`);
}

// Os sinais soltos, para usar no meio do texto ("toque em [sinal]").
const solto = (nome, miolo) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" aria-label="${nome}">${miolo}</svg>\n`;
const glifos = [
  { arquivo: 'glifo-mais.svg', nome: 'Botão de três pontinhos', svg: glifoMais(C.tinta) },
  { arquivo: 'glifo-compartilhar.svg', nome: 'Compartilhar', svg: glifoCompartilhar(C.tinta) },
  { arquivo: 'glifo-adicionar.svg', nome: 'Adicionar à Tela de Início', svg: glifoAdicionar(C.tinta) },
];
for (const g of glifos) {
  writeFileSync(join(AQUI, g.arquivo), solto(g.nome, g.svg));
  console.log(`gerado ${g.arquivo}`);
}

// Folha de conferência: como os passos ficam numa tela de celular, com um texto sugerido.
const html = `<!doctype html>
<html lang="pt-BR">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Áurea – como instalar no iPhone (conferência)</title>
<style>
  body { margin: 0; padding: 24px; background: #faf6ef; color: #2a2420; font: 15px/1.45 system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; }
  h1 { font: 700 22px/1.2 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, serif; margin: 0 0 4px; }
  .sub { color: #74685c; margin: 0 0 20px; }
  .grade { display: flex; flex-wrap: wrap; gap: 20px; }
  .passo { width: 340px; background: #fff; border: 1px solid #e8dfd1; border-radius: 18px; padding: 12px 12px 14px; box-sizing: border-box; }
  .passo img { display: block; width: 100%; height: auto; border-radius: 14px; }
  .n { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: #272052; color: #d9a441; font-weight: 700; font-size: 12.5px; margin-right: 6px; }
  h2 { font-size: 15.5px; margin: 12px 0 2px; }
  p { margin: 0; color: #74685c; font-size: 13.5px; }
  .glifos { margin-top: 24px; display: flex; gap: 22px; align-items: center; color: #74685c; font-size: 13.5px; }
  .glifos img { width: 22px; height: 22px; vertical-align: -5px; margin-right: 4px; }
</style>
<h1>Como instalar a Áurea no iPhone</h1>
<p class="sub">Ilustrações de cada passo, com um texto sugerido. Arquivos em design/instalar.</p>
<div class="grade">
${passos.map((p, i) => `  <div class="passo"><img src="${p.arquivo}" alt=""><h2><span class="n">${i + 1}</span>${p.titulo}</h2><p>${p.texto}</p></div>`).join('\n')}
</div>
<div class="glifos">
${glifos.map((g) => `  <span><img src="${g.arquivo}" alt="">${g.nome}</span>`).join('\n')}
</div>
</html>
`;
writeFileSync(join(AQUI, 'conferencia.html'), html);
console.log('gerado conferencia.html');
