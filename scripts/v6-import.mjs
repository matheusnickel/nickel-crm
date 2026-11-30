// V6 Imóveis (v6imoveis.com.br) no site NOVO (29/11: a V6 saiu da Tecimob; o tecimob-import não lê mais ela).
// Mesmo formato das outras imobiliárias:
//  - dados/v6.json          resumo de todos os imóveis (para o cruzamento com os clientes)
//  - dados/v6/<codigo>.json detalhes + todas as fotos do anúncio (PDF, capa e descritivo)
// O robots.txt de v6imoveis.com.br libera tudo ("Allow: /"; o www. é que bloqueia, por isso nunca usar o www.).
// A lista vem da busca do site (/imoveis?pagina=N, 15 por página), os detalhes da página de cada imóvel
// (/imovel/<slug>: fotos, endereço com número no ld+json e a descrição).
// O código ("ref") é o MESMO da Tecimob: os 332 que continuaram no site mantêm o código, o histórico e os complementos.
//
// Só prontos (igual era na Tecimob). O site novo não diz direito o que é lançamento (marca casa pronta como "lançamento"
// e não marca unidade de construtora), então:
//  - código que já esteve na Carteira (dados/entradas.json) entra: a Tecimob já tinha dito que era pronto;
//  - código até o 1645 que nunca entrou fica de fora: a Tecimob tinha dito que era obra/lançamento;
//  - código novo (acima do 1645, cadastrado depois da mudança) entra se o site não marcar lançamento, se a descrição não
//    falar em obra/planta/entrega e se o preço for redondo (unidade de construtora vem com centavos, "R$ 1.024.115,69").
// Os dados que a Tecimob trazia e o site novo não traz (tipo exato, condomínio, terreno, complemento, taxa, itens) são
// mantidos do arquivo anterior de cada imóvel.
// Roda à mão: node scripts/v6-import.mjs
import { writeFile, readdir, unlink, mkdir, readFile } from 'node:fs/promises';

const SITE = 'https://v6imoveis.com.br', NOME = 'V6 Imóveis', ARQ = 'v6';
const ULTIMO_TECIMOB = 1645; // maior código no site quando a V6 mudou de plataforma (29/11)
const HEAD = { headers: { 'User-Agent': 'Mozilla/5.0 (CarteiraNickel)' } };
const espera = ms => new Promise(s => setTimeout(s, ms));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const OUT = new URL(`../dados/${ARQ}.json`, import.meta.url), DIR = new URL(`../dados/${ARQ}/`, import.meta.url);

async function pega(url, tentativas = 3) {
  for (let t = 1; t <= tentativas; t++) {
    try { const r = await fetch(url, HEAD); if (r.ok) return await r.text(); if (r.status === 404 || r.status === 410) return ''; } catch (e) {}
    await espera(2000 * t);
  }
  throw new Error('não respondeu: ' + url);
}
const semAspas = h => h.split('\\"').join('"');

// 1) a lista
async function lista() {
  const m = new Map(); let total = 0;
  for (let p = 1; p <= 120; p++) {
    const s = semAspas(await pega(`${SITE}/imoveis?pagina=${p}`));
    const i = s.indexOf('"totalCount"'), j = s.lastIndexOf('"listings":[', i);
    if (i < 0 || j < 0) throw new Error('a busca do site mudou (página ' + p + ')');
    const arr = JSON.parse(s.slice(s.indexOf('[', j), s.lastIndexOf(']', i) + 1));
    total = +s.slice(i).match(/"totalCount":(\d+)/)[1];
    if (!arr.length) break;
    arr.forEach(x => { if (x.category === 'compra' && x.status === 'disponivel') m.set(String(x.ref), x); });
    if (p * 15 >= total + 15) break;
    await espera(500);
  }
  return { m, total };
}

// 2) a página de cada imóvel: fotos, endereço com número, descrição
async function pagina(x) {
  const h = await pega(`${SITE}/imovel/${x.slug}`); if (!h) return null;
  const s = semAspas(h);
  const ld = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => { try { return JSON.parse(m[1]); } catch { return null; } })
    .find(o => o && o['@type'] === 'RealEstateListing') || {};
  let desc = '';
  const r = s.match(/"detail":\{"photos":[^{}]*?"description":"((?:[^"\\]|\\.)*)"/) || s.match(/"description":"(\$[0-9a-f]+)","features"/);
  if (r && /^\$[0-9a-f]+$/.test(r[1])) { // texto longo: vai num pedaço à parte, "2a:T42f,<texto>"
    const k = r[1].slice(1) + ':T', i = s.indexOf(k);
    if (i >= 0) { const j = s.indexOf(',', i), len = parseInt(s.slice(i + k.length, j), 16); desc = Buffer.from(s.slice(j + 1)).subarray(0, len).toString().replace(/\\n[0-9a-f]+:[\s\S]*$/, ''); }
  } else if (r) { try { desc = JSON.parse('"' + r[1] + '"'); } catch { desc = r[1]; } }
  desc = desc.replace(/\\n/g, '\n').replace(/\\u([0-9a-f]{4})/gi, (m, c) => String.fromCharCode(parseInt(c, 16)))
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
    .replace(/\(41\)\s*99223\s*-?\s*6006\s*www\.v6imoveis\.com\.br\s*As informações estão sujeitas a alterações\.?\s*Consulte o corretor responsável\.?\s*$/i, '')
    // o site novo perdeu as quebras de linha ("área construídaTerreno de 480 m²3 suítes"): volta a quebra antes da maiúscula colada
    .replace(/([a-zà-ú²)\]])([A-ZÀ-Ú])/g, '$1\n$2').replace(/[ \t]+/g, ' ').trim();
  const ph = s.match(/"photos":(\[\{"url"[\s\S]*?\}\])/);
  let fotos = []; try { fotos = ph ? JSON.parse(ph[1]).map(p => p.url) : []; } catch {}
  if (!fotos.length && x.imageUrl) fotos = [x.imageUrl];
  const end = (ld.about && ld.about.address) || {};
  return { desc, fotos: [...new Set(fotos)], en: String(end.streetAddress || '').trim(), cidade: String(end.addressLocality || '').trim() };
}

const GEN = /^(casa|casas|sobrado|sobrados|apartamento|apartamentos|cobertura|terreno|lote|studio|sala|loja|chacara|sitio|lancamento|garden|imovel|residencia|kitnet|loft|flat)\b/;
function tipoV6(x, desc) {
  const tt = norm(x.title), d = norm(desc).slice(0, 260), ctx = tt + ' ' + d, ty = x.type;
  if (ty === 'sala_comercial' || /^(sala|loja|conjunto comercial|predio comercial|galpao|barracao)/.test(tt)) return 'Comercial';
  if (ty === 'chacara' || /^(chacara|sitio|fazenda)/.test(tt)) return '';
  if (ty === 'terreno' || /^(terreno|lote)\b/.test(tt)) return /condominio/.test(ctx) ? 'Terreno em condomínio' : 'Terreno';
  if (ty === 'cobertura' || /^cobertura/.test(tt) || /\bum[a]? (belissim[ao] )?cobertura/.test(d)) return 'Cobertura';
  if (/garden/.test(tt + ' ' + d.slice(0, 160))) return 'Apartamento garden';
  if (/^(casa )?sobrado/.test(tt) || /\bum (belissimo )?sobrado/.test(d)) return /condominio/.test(ctx) ? 'Sobrado em condomínio' : 'Sobrado';
  if (ty === 'casa' || /^casa/.test(tt)) return /(em|de) condominio|condominio fechado/.test(ctx) ? 'Casa em condomínio' : 'Casa';
  if (ty === 'apartamento' || ty === 'studio') return 'Apartamento';
  return '';
}
const ITENS = { 'suite master': 'Suíte master', 'closet': 'Closet', 'escritorio': 'Escritório', 'home theater': 'Home theater', 'lareira': 'Lareira', 'lavabo': 'Lavabo',
  'piso aquecido': 'Piso aquecido', 'automacao': 'Automação', 'piscina aquecida': 'Piscina aquecida', 'churrasqueira': 'Churrasqueira', 'espaco gourmet': 'Espaço gourmet',
  'sauna': 'Sauna', 'adega': 'Adega', 'hidromassagem': 'Hidromassagem', 'edicula': 'Edícula' };
const COND = { 'portaria 24': 'Portaria 24h', 'salao de festas': 'Salão de festas', 'academia': 'Academia', 'playground': 'Playground', 'brinquedoteca': 'Brinquedoteca',
  'salao de jogos': 'Salão de jogos', 'quadra de tenis': 'Quadra de tênis', 'quadra poliesportiva': 'Quadra poliesportiva', 'coworking': 'Coworking', 'pet place': 'Pet place', 'espaco pet': 'Pet place' };
const acha = (t, mapa) => [...new Set(Object.keys(mapa).filter(k => (' ' + t + ' ').includes(' ' + k + ' ')).map(k => mapa[k]))];
const m2 = s => { const n = parseFloat(String(s).replace(/^[.,]+/, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) || 0; return n >= 10 ? n : 0; };
const cidadeBonita = c => String(c || '').replace(/ (Dos|Das|Do|Da|De|E) /g, (m, p) => ' ' + p.toLowerCase() + ' ').trim();
const LAN = /em constru[cç][aã]o|na planta|lan[cç]amento|previs[aã]o de entrega|entrega prevista|entrega em (20\d\d|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)|tabela de vendas|fluxo de pagamento/i;

const { m, total } = await lista();
await mkdir(DIR, { recursive: true });
let anterior = 0; try { anterior = JSON.parse(await readFile(OUT, 'utf8')).total || 0; } catch {}
const visto = new Set(); try { const E = JSON.parse(await readFile(new URL('../dados/entradas.json', import.meta.url), 'utf8')); Object.values(E.por.v6 || {}).forEach(l => l.forEach(c => visto.add(String(c)))); } catch {}
if (visto.size < 100) throw new Error('não achei o histórico da V6 em dados/entradas.json');

const imoveis = [], cont = { lan: 0, nunca: 0, falhas: 0, semTipo: 0 }, fila = [...m.values()];
const trabalhador = async () => {
  while (fila.length) {
    const x = fila.shift(), c = String(x.ref);
    try {
      const jaFoi = visto.has(c), novo = !jaFoi && /^\d+$/.test(c) && +c > ULTIMO_TECIMOB;
      if (!jaFoi && !novo) { cont.nunca++; continue; }
      if (novo && (x.kind === 'lancamento' || LAN.test(x.title) || x.price % 1 !== 0)) { cont.lan++; continue; }
      const P = await pagina(x); await espera(400);
      if (!P) { cont.falhas++; continue; }
      if (novo && LAN.test(P.desc)) { cont.lan++; continue; }
      let A = {}; try { A = JSON.parse(await readFile(new URL(c + '.json', DIR), 'utf8')); } catch {}
      const t = A.t || tipoV6(x, P.desc);
      if (!t) { cont.semTipo++; continue; }
      const casa = /^(Casa|Sobrado)/.test(t), terreno = /^Terreno/.test(t), area = +x.area || 0;
      const dt = norm(P.desc), terr = (P.desc.match(/terreno (?:de|com)\s*([\d.,]+)\s*m/i) || P.desc.match(/([\d.,]+)\s*m²?\s*de terreno/i) || [])[1];
      const at = A.at || (casa ? Math.round(m2(terr || 0)) : terreno ? Math.round(area || A.atot || A.a || m2((P.desc.match(/([\d.,]+)\s*m²?\s*(?:de área\s*)?privativ/i) || [])[1] || 0)) : 0);
      // a área do site novo às vezes é o terreno ou a total (casa 1449: 605 = terreno; sala 986: 133 = total): vale o que a descrição diz
      const priv = m2((P.desc.match(/([\d.,]+)\s*m²?\s*(?:de área\s*)?privativ/i) || [])[1] || 0), constr = m2((P.desc.match(/([\d.,]+)\s*m²?\s*de área constru/i) || [])[1] || 0);
      // (o que veio da Tecimob, que tinha os campos separados, vale primeiro)
      const ac = casa ? (A.ac || constr || priv || area) : (A.ac || 0), ap = casa || terreno ? (A.ap || 0) : (A.ap || priv || area);
      const mob = /semi[- ]?mobiliad/i.test(P.desc) ? 'm' : /(totalmente |todo )mobiliad|\bmobiliad[oa]\b/i.test(P.desc) ? 's' : '';
      const e = A.e || (GEN.test(norm(x.title)) || x.title.length > 40 ? '' : x.title.trim());
      const i = {
        c, t, cat: A.cat || x.type, ti: A.ti || (GEN.test(norm(x.title)) ? x.title : ''),
        b: x.neighborhood || A.b || '', ci: cidadeBonita(x.city || P.cidade || A.ci || ''),
        q: +x.bedrooms || A.q || 0, s: +x.suites || A.s || 0, v: +x.parkingSpots || A.v || 0,
        a: 0, at: casa || terreno ? at : 0, aq: 0,
        mo: A.mo || mob, ob: 'r', p: Math.round(+x.price || 0),
        f: P.fotos[0] || A.f || '', e, en: P.en || A.en || x.street || '', cp: A.cp || '', bl: A.bl || '', ref: '',
        u: `${SITE}/imovel/${x.slug}`, du: x.updatedAt ? String(Math.floor(Date.parse(x.updatedAt + '-03:00') / 1000)) : ''
      };
      // área: a da Tecimob fica (casa e terreno sempre; apartamento quando ela tinha a privativa); senão a da descrição
      const nova = Math.round(terreno ? (at || area) : casa ? ac : ap);
      i.a = A.a && (casa || terreno || A.ap > 0 || !nova) ? A.a : nova;
      i.aq = A.aq && (casa || terreno || A.ap > 0 || !nova) ? A.aq : nova;
      if (i.p && i.a && i.p / i.a > 200000) { console.log(`  ${c}: preço ${x.price} para ${i.a} m² parece erro de digitação; fica sob consulta`); i.p = 0; }
      const detalhe = Object.assign({}, i, {
        cond: Math.round(+x.condoFee || A.cond || 0), iptu: Math.round(+x.iptu || A.iptu || 0), bh: +x.bathrooms || A.bh || 0,
        ap, atot: A.atot || 0, ac, apa: A.apa || 0, mob: i.mo === 's', ano: +x.yearBuilt || A.ano || 0,
        itens: (A.itens && A.itens.length) ? A.itens : acha(dt, ITENS), condItens: (A.condItens && A.condItens.length) ? A.condItens : acha(dt, COND),
        descricao: P.desc || A.descricao || '', fotos: P.fotos.length ? P.fotos : (A.fotos || [])
      });
      await writeFile(new URL(c + '.json', DIR), JSON.stringify(detalhe));
      imoveis.push(i);
    } catch (e) { cont.falhas++; console.log('  ' + c + ': ' + e.message); }
  }
};
await Promise.all([trabalhador(), trabalhador()]);
if (imoveis.length < Math.max(3, anterior * 0.7)) throw new Error(`${NOME}: importação incompleta, ${imoveis.length} (antes ${anterior}), falhas ${cont.falhas}`);
const ativos = new Set(imoveis.map(i => i.c));
for (const f of await readdir(DIR)) if (f.endsWith('.json') && !ativos.has(f.replace('.json', ''))) await unlink(new URL(f, DIR));
imoveis.sort((a, b) => b.p - a.p);
await writeFile(OUT, JSON.stringify({ fonte: `${NOME} (${new URL(SITE).hostname}, só prontos)`, atualizadoEm: new Date().toISOString(), total: imoveis.length, imoveis }));
const porTipo = {}; imoveis.forEach(i => { porTipo[i.t] = (porTipo[i.t] || 0) + 1; });
console.log(`Estoque da ${NOME}: ${imoveis.length} imóveis prontos à venda (${m.size} à venda no site de ${total}; ${cont.nunca} que a Tecimob dizia ser obra/lançamento, ${cont.lan} lançamentos novos, ${cont.semTipo} sem tipo, ${cont.falhas} falhas).`, porTipo,
  `| endereço ${imoveis.filter(i => i.en).length} · complemento ${imoveis.filter(i => i.cp).length} · sem bairro ${imoveis.filter(i => !i.b).length}`);
