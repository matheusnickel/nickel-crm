// Copia os imóveis à venda em Curitiba do site da Connectare Imóveis (connectareimoveis.com.br) para a Carteira, no mesmo formato das outras:
//  - dados/connectare.json          resumo de todos os imóveis (para o cruzamento com os clientes)
//  - dados/connectare/<codigo>.json detalhes + todas as fotos do anúncio (PDF, capa e descritivo)
// 04/12, pedido do Matheus ("complemento é muito importante dessa imob"). Plataforma ImobiBrasil. robots.txt: "Allow: /" e aponta o
// sitemap.xml: a lista vem de lá (/imovel/<id>/<tipo>-venda-<cidade>-pr-<bairro>...; locação fica de fora) e os dados da página de cada
// imóvel (em ISO-8859-1): caixa "tags" (Código, Endereço, COMPLEMENTO, Bairro, Condomínio = nome do prédio, áreas, Em Condomínio,
// Mobiliado, Construído em), etiquetas do topo (valor, condomínio R$, IPTU, quartos, suítes, banheiros, vagas) e a galeria
// (<img class="item-lista" ... alt="... - foto N">; as outras fotos da página são de imóveis relacionados).
// Complemento: o campo "Complemento" como está no cadastro; sem ele, o que vem depois do número no endereço ("Rua X, 50, 17" → "17").
// Código = o número do anúncio no link (/imovel/4056796/...); ref = o "Código" deles (6016626-15, Ap114, Ca012...).
// 04/12 (pedido dele): só entram os anúncios COM complemento (número da unidade, do site ou do cofre) — ver so-complemento.mjs.
// Roda à mão: node scripts/connectare-import.mjs
import { writeFile, readdir, unlink, mkdir, readFile } from 'node:fs/promises';
import { cofre, temComplemento } from './so-complemento.mjs';

const SITE = 'https://www.connectareimoveis.com.br';
const HEAD = { headers: { 'User-Agent': 'Mozilla/5.0 (CarteiraNickel)' } };
const OUT = new URL('../dados/connectare.json', import.meta.url);
const DIR = new URL('../dados/connectare/', import.meta.url);

const espera = ms => new Promise(s => setTimeout(s, ms));
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const norm = s => slug(s).replace(/-/g, ' ');
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', atilde: 'ã', otilde: 'õ', ccedil: 'ç',
  acirc: 'â', ecirc: 'ê', ocirc: 'ô', agrave: 'à', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Atilde: 'Ã', Otilde: 'Õ', Ccedil: 'Ç', Acirc: 'Â',
  Ecirc: 'Ê', Ocirc: 'Ô', sup2: '²', ordm: 'º', ordf: 'ª', deg: '°', ndash: '–', mdash: '—', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', rsaquo: '', hellip: '…' };
const entidades = s => String(s || '').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&([a-z0-9]+);/gi, (m, n) => ENT[n] ?? m);
const texto = s => entidades(String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
const linha = s => texto(s).replace(/\s+/g, ' ').trim();
const metros = s => { const m = String(s || '').match(/[\d.,]+/); if (!m) return 0; const t = m[0]; return parseFloat(/,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/[.,]/g, '')) || 0; };
const reais = s => { const n = Number(String(s || '').replace(/,\d{2}\s*$/, '').replace(/\D/g, '')) || 0; return n < 10 ? 0 : n; };
const nomeProprio = s => String(s || '').toLowerCase().replace(/(^|[\s(/-])(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Dos|Das|E|By)\b/g, x => x.toLowerCase());

// "Apartamento", "Casa em Condomínio", "Sobrado", "Apartamento Garden", "Sala Comercial / Nova"… → tipos da Carteira
function tipoCarteira(tipo, condFechado) {
  const t = norm(tipo), cond = /condominio/.test(t) || condFechado;
  if (/chacara|fazenda|sitio|haras|rural/.test(t)) return '';
  if (/sala|loja|predio|comercial|galpao|barracao|conjunto|ponto|hotel|industrial/.test(t)) return 'Comercial';
  if (/garden/.test(t)) return 'Apartamento garden';
  if (/cobertura/.test(t)) return 'Cobertura';
  if (/apartamento|studio|loft|flat|kitnet|duplex|triplex/.test(t)) return 'Apartamento';
  if (/terreno|lote/.test(t)) return cond ? 'Terreno em condomínio' : 'Terreno';
  if (/sobrado/.test(t)) return cond ? 'Sobrado em condomínio' : 'Sobrado';
  if (/casa|residencia/.test(t)) return cond ? 'Casa em condomínio' : 'Casa';
  return '';
}
// características → os mesmos rótulos da J8 (vão para a capa do book); aceita singular e plural
const ITENS = {
  'suite master': 'Suíte master', 'closet': 'Closet', 'escritorio': 'Escritório', 'home theater': 'Home theater', 'lareira': 'Lareira', 'lavabo': 'Lavabo',
  'piso aquecido': 'Piso aquecido', 'ar central': 'Ar central', 'ar condicionado central': 'Ar central', 'aquecimento central': 'Aquecimento central',
  'automacao': 'Automação', 'piscina': 'Piscina', 'piscina aquecida': 'Piscina aquecida', 'churrasqueira': 'Churrasqueira', 'espaco gourmet': 'Espaço gourmet',
  'sauna': 'Sauna', 'adega': 'Adega', 'hidromassagem': 'Hidromassagem', 'hidro': 'Hidromassagem', 'banheira': 'Hidromassagem', 'jardim': 'Jardim', 'quintal': 'Quintal',
  'terraco': 'Terraço', 'sacada': 'Sacada', 'deck': 'Deck', 'mezanino': 'Mezanino', 'biblioteca': 'Biblioteca', 'living hall': 'Living hall', 'estar intimo': 'Estar íntimo',
  'elevador privativo': 'Elevador privativo', 'edicula': 'Edícula', 'cinema': 'Home theater', 'brinquedoteca': 'Brinquedoteca'
};
const COND = {
  'portaria 24 horas': 'Portaria 24h', 'portaria 24h': 'Portaria 24h', 'seguranca 24 horas': 'Vigilância 24h', 'salao de festas': 'Salão de festas', 'academia': 'Academia',
  'sala fitness': 'Academia', 'playground': 'Playground', 'brinquedoteca': 'Brinquedoteca', 'salao de jogos': 'Salão de jogos', 'quadra de tenis': 'Quadra de tênis',
  'quadra poliesportiva': 'Quadra poliesportiva', 'bosque': 'Bosque', 'spa': 'Spa', 'cinema': 'Cinema', 'piscina': 'Piscina', 'piscina aquecida': 'Piscina aquecida',
  'espaco gourmet': 'Espaço gourmet', 'pet place': 'Pet place', 'sauna': 'Sauna', 'coworking': 'Coworking'
};
const rotulos = (lista, mapa) => [...new Set(lista.map(x => { const n = norm(x); return mapa[n] || mapa[n.replace(/s$/, '')] || mapa[n.replace(/s(\s|$)/g, '$1')]; }).filter(Boolean))];

async function pega(url, tentativas = 3) {
  for (let t = 1; t <= tentativas; t++) {
    try { const r = await fetch(url, HEAD); if (r.ok) return new TextDecoder('latin1').decode(new Uint8Array(await r.arrayBuffer())); } catch (e) {}
    await espera(2000 * t);
  }
  throw new Error('Connectare não respondeu: ' + url);
}

// 1) a lista: o sitemap, só os anúncios à venda (a cidade confere na página)
const mapa = await pega(`${SITE}/sitemap.xml`);
const urls = [...new Set([...mapa.matchAll(/<loc>\s*(https:\/\/www\.connectareimoveis\.com\.br\/imovel\/\d+\/[^<\s]+)\s*<\/loc>/g)].map(m => m[1]))]
  .filter(u => /-venda-/.test(u.split('/').pop()));
if (urls.length < 40) throw new Error('Lista de imóveis estranha: ' + urls.length);

// 2) a ficha de cada imóvel
function ficha(bruto, u) {
  const html = bruto.replace(/<style[\s\S]*?<\/style>/gi, '');
  const det = {}; // "Endereço" -> "Rua Moyses Marcondes, 213"
  const tags = (html.match(/<div class="tags" id="desc_tags">([\s\S]*?)<\/div>\s*<div class="descricao"/) || [])[1] || '';
  for (const m of tags.matchAll(/<p>([^<:]+):\s*<b>([\s\S]*?)<\/b>\s*<\/p>/g)) { const k = linha(m[1]); if (k && !(k in det)) det[k] = linha(m[2]); }
  const top = {}; // etiquetas do topo: "Condomínio" -> "R$ 1.020,00", "Dormitórios" -> "3"
  for (const m of html.matchAll(/<div class="info__tag">\s*<p>([\s\S]*?)<\/p>\s*<p>([\s\S]*?)<\/p>/g)) {
    const a = linha(m[1]), b = m[2];
    if (a) top[a] = linha(b); else { const n = (b.match(/<b>\s*([\d.,]+)\s*<\/b>/) || [])[1] || '', k = linha(b.replace(/<b>[\s\S]*?<\/b>/, '')); if (k) top[k] = n; }
  }
  const num = (...ks) => { for (const k of ks) if (top[k] != null) return +String(top[k]).replace(/\D/g, '') || 0; return 0; };
  const h1 = linha((html.match(/<h1 class="info__title">([\s\S]*?)<\/h1>/) || [])[1]);
  // "Casa em Condomínio para Venda, Curitiba / PR"
  const tipoSite = (h1.match(/^(.*?)\s+para\s+(Venda|Loca)/i) || [])[1] || '';
  const venda = /para\s+Venda/i.test(h1);
  const cidade = ((h1.match(/,\s*([^,/]+?)\s*\/\s*[A-Z]{2}\s*$/) || [])[1] || '').trim();
  const c = (u.match(/\/imovel\/(\d+)\//) || [])[1] || '';
  const t = tipoCarteira(tipoSite, /^sim/i.test(det['Em Condomínio'] || ''));
  // endereço: "Rua X, 50" fica no endereço; o que vem depois do número ("17", "1006, 16º andar") é da unidade
  const partes = String(det['Endereço'] || '').split(',').map(s => s.trim()).filter(Boolean);
  const en = partes.slice(0, 2).join(', '), resto = partes.slice(2).join(', ');
  const cp = String(det['Complemento'] || '').trim() || resto;
  const util = metros(det['Área Útil'] || det['Área Privativa']), constr = metros(det['Área Construída']), atot = metros(det['Área Total']);
  const casa = /^(Casa|Sobrado)/.test(t), terreno = /^Terreno/.test(t);
  // "Área Terreno" com 1 m² (erro de cadastro) não vale; terreno sem esse campo usa a total (ou a útil)
  const aterr = (x => x >= 20 ? x : 0)(metros(det['Área Terreno'])) || (terreno ? atot || util : 0);
  const ap = casa ? (constr || util) : (util || constr);
  // características: "Áreas Comuns" é do prédio; "Áreas Privativas" e "Características" são do imóvel
  const caixas = {};
  for (const m of html.matchAll(/<div class="cxSpan">([^<]*)<\/div>([\s\S]*?)<div class="clear">/g))
    caixas[norm(m[1])] = [...m[2].matchAll(/<div class="cxItem">([\s\S]*?)<\/div>/g)].map(x => linha(x[1]));
  const priv = (caixas['areas privativas'] || []).concat(caixas['caracteristicas'] || []), comum = (caixas['areas comuns'] || []).concat(caixas['infraestrutura'] || []);
  const semi = priv.some(x => /semi.?mobiliad/.test(norm(x))), mob = /^sim/i.test(det['Mobiliado'] || '') || priv.some(x => /^mobiliad/.test(norm(x)));
  const fotos = [...new Set([...html.matchAll(/<img class="item-lista"[^>]*\ssrc="(https:\/\/[^"]+\/imagens\/imoveis\/[^"]+)"[^>]*alt="[^"]*foto \d+"/g)].map(m => m[1]))];
  const ano = +(det['Construído em'] || 0) || 0;
  const i = {
    c, t, cat: nomeProprio(tipoSite), ti: h1,
    b: linha(det['Bairro'] || ''), ci: cidade,
    q: num('Dormitórios', 'Dormitório'), s: num('Suítes', 'Suíte'), v: num('Vagas', 'Vaga'),
    a: Math.round(terreno ? (aterr || atot || ap) : (ap || atot)), at: Math.round(casa || terreno ? aterr : 0),
    aq: Math.round(terreno ? (aterr || atot) : ap), // área da conta: privativa/construída; terreno = terreno; nunca a total
    mo: mob ? 's' : semi ? 'm' : 'n', ob: ano > new Date().getFullYear() ? 'p' : 'r',
    p: reais((html.match(/id="info__valor"[^>]*>([^<]*)/) || [])[1]),
    f: fotos[0] || '', e: det['Condomínio'] || '',
    en, cp, bl: '', ref: det['Código'] || '', u, du: ''
  };
  const detalhe = Object.assign({}, i, {
    cond: reais(top['Condomínio']), iptu: reais(top['IPTU']), bh: num('Banheiros', 'Banheiro'),
    ap, atot, ac: casa ? ap : 0, apa: 0, mob: mob || semi, ano,
    itens: rotulos(priv, ITENS), condItens: rotulos(comum, COND),
    descricao: texto((html.match(/id="desc_descricao">([\s\S]*?)(?:<div class="fonte_padrao|<\/div>)/) || [])[1]).replace(/^Descrição do Imóvel\s*/i, ''), fotos
  });
  return { i, detalhe, venda, cidade };
}

await mkdir(DIR, { recursive: true });
let anterior = 0;
try { const a = JSON.parse(await readFile(OUT, 'utf8')); anterior = a.noSite || a.total || 0; } catch {}
const imoveis = [], semTipo = {}, fora = {}, vistos = new Set(), doCofre = cofre('connectare'), semComp = [];
let falhas = 0, lidos = 0;
const fila = urls.slice();
async function trabalhador() {
  while (fila.length) {
    const u = fila.shift();
    try {
      const { i, detalhe, venda, cidade } = ficha(await pega(u), u);
      if (!i.c || vistos.has(i.c)) continue;
      vistos.add(i.c);
      if (!venda) { fora['não é venda'] = (fora['não é venda'] || 0) + 1; continue; }
      if (norm(cidade) !== 'curitiba') { fora[cidade || '?'] = (fora[cidade || '?'] || 0) + 1; continue; }
      if (!i.t) { semTipo[i.cat || '?'] = (semTipo[i.cat || '?'] || 0) + 1; continue; }
      lidos++;
      const k = doCofre(i.c), cp = String(i.cp || '').trim() || k.cp;
      if (!temComplemento(cp)) { semComp.push(`${i.ref} ${i.t} (${cp || 'vazio'})`); continue; } // sem complemento: não entra
      i.cp = detalhe.cp = cp; if (!i.bl && k.bl) i.bl = detalhe.bl = k.bl;
      await writeFile(new URL(i.c + '.json', DIR), JSON.stringify(detalhe));
      imoveis.push(i);
    } catch (e) { falhas++; }
    await espera(250);
  }
}
await Promise.all([trabalhador(), trabalhador(), trabalhador()]);

if (lidos < Math.max(30, anterior * 0.8)) throw new Error(`Importação incompleta: ${lidos} lidos no site (antes ${anterior}), falhas ${falhas}`);
const ativos = new Set(imoveis.map(i => i.c));
for (const f of await readdir(DIR)) if (f.endsWith('.json') && !ativos.has(f.replace('.json', ''))) await unlink(new URL(f, DIR));
imoveis.sort((a, b) => b.p - a.p);
await writeFile(OUT, JSON.stringify({ fonte: 'Connectare Imóveis (connectareimoveis.com.br, à venda em Curitiba)', atualizadoEm: new Date().toISOString(), total: imoveis.length, noSite: lidos, imoveis }));
console.log(`Estoque da Connectare: ${imoveis.length} imóveis COM complemento (${lidos} à venda em Curitiba no site; ${semComp.length} sem complemento ficaram fora; ${urls.length} no sitemap, ${falhas} falhas). Fora:`, fora);
if (semComp.length) console.log('Sem complemento (fora):', semComp.join(' · '));
if (Object.keys(semTipo).length) console.log('Tipos fora da Carteira:', semTipo);
const porTipo = {}; imoveis.forEach(i => { porTipo[i.t] = (porTipo[i.t] || 0) + 1; });
console.log('Por tipo:', porTipo);
console.log(`com número ${imoveis.filter(i => /,\s*\S+$/.test(i.en)).length} | com complemento ${imoveis.filter(i => i.cp).length} | com condomínio ${imoveis.filter(i => i.e).length} | sem foto ${imoveis.filter(i => !i.f).length} | sem área ${imoveis.filter(i => !i.aq).length}`);
