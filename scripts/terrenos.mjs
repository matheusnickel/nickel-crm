// Terreno das casas que a imobiliária não informa (30/11, pedido do Matheus: a Claudia pediu no mínimo 800 m² de terreno e aparecia
// casa da A. Gonçalves sem terreno — a Gonçalves não informa o terreno em nenhuma casa, e a Carteira deixava passar "na dúvida").
// Agora casa SEM terreno não passa no filtro de terreno mínimo (carteira.html, j8Score). Antes disso, este script procura o terreno:
//  1) no MESMO imóvel anunciado por outra imobiliária (grupo de dados/repetidos.json) que informe o terreno;
//  2) no texto do anúncio ("terreno de 914,49 m²", "Terreno com 3.847,96 m²", "terreno cerca de 1000m"), menos quando o trecho fala do
//     condomínio ("condomínio com terreno de 40.000 m²").
// Grava `at` no resumo e no detalhe, e `atf` = de onde veio ("r" repetido, "t" texto). Roda no repetidos.mjs, depois dos grupos.
// À mão: node scripts/terrenos.mjs
import { readFile, writeFile } from 'node:fs/promises';

const D = new URL('../dados/', import.meta.url);
const ARQ = { j8: 'j8', gon: 'goncalves', sis3: 'sis3', zireh: 'zireh', arya: 'arya', prates: 'prates', pilar: 'pilar', entre: 'entre', v6: 'v6', corretare: 'corretare', mybroker: 'mybroker', nn: 'nn', habitec: 'habitec', uniko: 'uniko', baumhaus: 'baumhaus', sym: 'sym', connectare: 'connectare', apolar: 'apolar' };
const CASA = t => /casa|sobrado/i.test(String(t || '')) && !/comercial/i.test(String(t || ''));
const num = s => +String(s).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.') || 0;
export function terrenoDoTexto(txt) {
  const t = String(txt || '').replace(/&sup2;/g, '²').replace(/\s+/g, ' ');
  const N = '(?<![\\d.,])(\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d{2,5}(?:,\\d+)?)\\s*(?:m²|m2|m\\b|metros)';
  // "terreno de 914,49 m²", "Terreno cerca de 1000m", "terreno exclusivo de 886 m²" (sem vírgula no meio: "terreno amplo, a casa tem 356 m²" não é o terreno)
  const A = new RegExp('terreno\\b([^.;:,\\n]{0,30}?)' + N, 'gi'), B = new RegExp(N + '\\s*(?:de|do)\\s+terreno\\b', 'gi'); // e "703,60 m² de terreno"
  // primeiro o "X m² de terreno" (em "1.492 m² de terreno - 430 m² de área privativa" o 430 não é o terreno)
  for (const m of [...t.matchAll(B)].map(m => [m.index, '', m[1]]).concat([...t.matchAll(A)].map(m => [m.index, m[1], m[2]]))) {
    const antes = t.slice(Math.max(0, m[0] - 40), m[0]) + m[1];
    if (/condom[ií]nio|empreendimento|loteamento|[áa]rea comum|residencial com/i.test(antes) || /constru|ocupad|edifica|casa|sobrado|[-–*|]|\se\s/i.test(m[1])) continue;
    const v = num(m[2]); if (v >= 80 && v <= 30000) return Math.round(v);
  }
  return 0;
}

const est = {}, todos = new Map();
for (const [src, arq] of Object.entries(ARQ)) {
  try { est[src] = JSON.parse(await readFile(new URL(arq + '.json', D), 'utf8')); } catch (e) { continue; }
  est[src].imoveis.forEach(i => todos.set(src + ':' + i.c, i));
}
let grupos = []; try { grupos = JSON.parse(await readFile(new URL('repetidos.json', D), 'utf8')).grupos; } catch (e) {}
const doGrupo = new Map(); grupos.forEach(g => g.forEach(k => doGrupo.set(k, g)));

const conta = { r: 0, t: 0, sem: 0 }, mudou = new Set();
for (const [src, j] of Object.entries(est)) for (const i of j.imoveis) {
  if (!CASA(i.t) || i.at > 0 && i.atf !== 'r' && i.atf !== 't') continue; // o que a imobiliária informa manda
  let at = 0, f = '';
  const irmao = (doGrupo.get(src + ':' + i.c) || []).map(k => todos.get(k)).find(o => o && o !== i && o.at > 0 && !o.atf);
  if (irmao) { at = irmao.at; f = 'r'; }
  let d = null; const fd = new URL(`${ARQ[src]}/${i.c}.json`, D);
  if (!at) { try { d = JSON.parse(await readFile(fd, 'utf8')); at = terrenoDoTexto(d.descricao); f = at ? 't' : ''; } catch (e) {} }
  if (at === (i.at || 0) && (f || '') === (i.atf || '')) { if (at) conta[f]++; else conta.sem++; continue; }
  i.at = at; if (f) i.atf = f; else delete i.atf;
  if (at) conta[f]++; else conta.sem++;
  try { d = d || JSON.parse(await readFile(fd, 'utf8')); d.at = at; if (f) d.atf = f; else delete d.atf; await writeFile(fd, JSON.stringify(d)); } catch (e) {}
  mudou.add(src);
}
for (const src of mudou) await writeFile(new URL(ARQ[src] + '.json', D), JSON.stringify(est[src]));
console.log(`Terreno das casas: ${conta.r} pelo mesmo imóvel em outra imobiliária, ${conta.t} pelo texto do anúncio, ${conta.sem} continuam sem terreno.`);
