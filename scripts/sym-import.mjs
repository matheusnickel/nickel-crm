// Copia os imóveis à venda em Curitiba da SYM Imóveis (symimoveis.com.br) para a Carteira, no mesmo formato das outras:
//  - dados/sym.json          resumo (para o cruzamento com os clientes)
//  - dados/sym/<referência>.json detalhes + fotos (PDF, capa e descritivo)
// 01/12, pedido do Matheus ("coloca eles tbm"): tudo à venda em Curitiba. Lançamento entra como "na planta" (ob 'p').
// Site WordPress com dados do Vista. robots.txt: proíbe /busca, ?s=, /galeria/, /wp-json/, ?order=, ?section= (NÃO usar);
// a lista vem do sitemap (sitemap-imoveis.xml: /imovel/<slug>/ref-N/) e os dados da página de cada imóvel: ld+json (endereço, fotos,
// texto) e o quadro "Referência · Área privativa · Suítes · Quartos · Vagas · Valor de venda · Condomínio · IPTU" + "Diferenciais".
// A SYM NÃO mostra complemento (só rua e número). Fotos: só as que estão na própria página (~6; a galeria completa fica em /galeria/,
// que o robots.txt proíbe).
// Fora: studio, kitnet, loft, flat, chácara, outras cidades e sem preço ("Sob consulta").
// Roda à mão: node scripts/sym-import.mjs
import { writeFile, readdir, unlink, mkdir, readFile } from 'node:fs/promises';

const SITE = 'https://symimoveis.com.br';
const HEAD = { headers: { 'User-Agent': 'Mozilla/5.0 (CarteiraNickel)', 'Accept-Encoding': 'gzip' } };
const D = new URL('../dados/', import.meta.url);
const OUT = new URL('sym.json', D), DIR = new URL('sym/', D);
const espera = ms => new Promise(s => setTimeout(s, ms));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ent = s => String(s || '').replace(/&#0?39;|&apos;|&#8217;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#8211;/g, '–').replace(/&#8212;/g, '—');
const reais = s => +String(s || '').replace(/[^\d,]/g, '').replace(',', '.') || 0;
const num = s => +String(s || '').replace(',', '.') || 0;

// tipo do link ("pronto-casa-em-condominio-a-venda-...") → tipo da Carteira ('' = fica de fora)
const TIPO = {
  'apartamento': 'Apartamento', 'garden': 'Apartamento garden', 'cobertura': 'Cobertura', 'duplex': 'Apartamento', 'triplex': 'Apartamento',
  'casa': 'Casa', 'casa-em-condominio': 'Casa em condomínio', 'sobrado': 'Sobrado', 'sobrado-em-condominio': 'Sobrado em condomínio',
  'terreno': 'Terreno', 'terreno-em-condominio': 'Terreno em condomínio',
  'salasconjuntos': 'Comercial', 'loja': 'Comercial', 'casa-comercial': 'Comercial', 'predio-comercial': 'Comercial', 'galpao': 'Comercial', 'ponto-comercial': 'Comercial',
  'studio': '', 'kitnet': '', 'loft': '', 'flat': '', 'chacara': '', 'sitio': '', 'fazenda': ''
};
const ITENS = {
  'churrasqueira': 'Churrasqueira', 'churrasqueira privativa': 'Churrasqueira', 'lareira': 'Lareira', 'closet': 'Closet', 'sacada': 'Sacada', 'varanda': 'Sacada',
  'varanda gourmet': 'Varanda gourmet', 'sacada com churrasqueira': 'Churrasqueira', 'escritorio': 'Escritório', 'home office': 'Escritório', 'quintal': 'Quintal',
  'jardim privativo': 'Jardim', 'despensa': 'Despensa', 'area de servico': 'Área de serviço', 'sauna privativa': 'Sauna', 'piscina privativa': 'Piscina', 'lavabo': 'Lavabo',
  'ar condicionado': 'Ar-condicionado', 'ar central': 'Ar-condicionado', 'copa': 'Copa', 'copa cozinha': 'Copa', 'cozinha americana': 'Cozinha americana', 'deposito': 'Depósito'
};
const COND = {
  'portaria 24 horas': 'Portaria 24h', 'vigilancia 24 horas': 'Vigilância 24h', 'salao de festas': 'Salão de festas', 'sala fitness': 'Academia', 'academia': 'Academia',
  'playground': 'Playground', 'brinquedoteca': 'Brinquedoteca', 'salao de jogos': 'Salão de jogos', 'quadra poliesportiva': 'Quadra poliesportiva', 'quadra de esportes': 'Quadra poliesportiva',
  'spa': 'Spa', 'cinema': 'Cinema', 'piscina coletiva': 'Piscina', 'piscina aquecida': 'Piscina', 'espaco gourmet': 'Espaço gourmet', 'pet place': 'Pet place', 'espaco pet': 'Pet place',
  'coworking': 'Coworking', 'elevador': 'Elevador', 'bicicletario': 'Bicicletário', 'gerador': 'Gerador', 'churrasqueira do condominio': 'Churrasqueira coletiva', 'sauna': 'Sauna'
};

async function pega(url, tentativas = 3) {
  for (let t = 1; t <= tentativas; t++) {
    try { const r = await fetch(url, HEAD); if (r.ok) return await r.text(); if (r.status === 404 || r.status === 410) return ''; } catch (e) {}
    await espera(2000 * t);
  }
  throw new Error('SYM não respondeu: ' + url);
}

// nome do bairro com a grafia das outras imobiliárias
const GRAFIA = new Map();
{
  const conta = new Map();
  for (const f of await readdir(D)) {
    if (!f.endsWith('.json') || /^(sym|repetidos|entradas|complementos|opcionais)/.test(f)) continue;
    try { for (const i of JSON.parse(await readFile(new URL(f, D), 'utf8')).imoveis || []) if (i.b) { const k = norm(i.b), c = conta.get(k) || {}; c[i.b] = (c[i.b] || 0) + 1; conta.set(k, c); } } catch (e) {}
  }
  for (const [k, c] of conta) GRAFIA.set(k, Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]);
}
const bairroDe = b => { const x = String(b || '').replace(/\s+/g, ' ').trim(); return GRAFIA.get(norm(x)) || x.replace(/\b(Do|Da|De|Dos|Das)\b/g, m => m.toLowerCase()); };

function ficha(html, u) {
  const m = u.match(/\/imovel\/(pronto|lancamento)-(.+?)-a-venda-.*\/ref-(\d+)\/?$/); if (!m) return { fora: 'link' };
  const [, sit, tslug, ref] = m;
  let tipo = TIPO[tslug]; if (tipo === undefined) return { fora: 'tipo ' + tslug }; if (!tipo) return { fora: tslug };
  const lds = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(x => { try { return JSON.parse(x[1]); } catch (e) { return null; } }).filter(Boolean);
  const ap = lds.find(o => o.address) || {}, ad = ap.address || {};
  const t = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' | ')
    .replace(/(\s*\|\s*)+/g, ' | ').replace(/\s+/g, ' ');
  const a = t.indexOf('À venda ·'), b = t.indexOf('Entrar em contato', a); if (a < 0 || b < 0) return null;
  const q = t.slice(a, b).split(' | ').map(s => ent(s.trim()));
  const val = r => { const k = q.findIndex(s => s === r); return k >= 0 ? q[k + 1] : ''; };
  // "Rua Romédio Dorigo, 148 - Água Verde - Curitiba/PR"
  const linha = q.find(s => / - [^-]+\/[A-Z]{2}$/.test(s)) || '';
  const pl = linha.split(' - '), cidade = (pl[pl.length - 1] || '').split('/')[0].trim();
  if (norm(cidade || ad.addressLocality) !== 'curitiba') return { fora: 'outra cidade' };
  const bairro = bairroDe(pl.length >= 3 ? pl[pl.length - 2] : '');
  const en = ent(ad.streetAddress || (pl.length >= 3 ? pl.slice(0, -2).join(' - ') : '')).trim();
  const preco = reais(val('Valor de venda')); if (preco < 1000) return { fora: 'sem preço' };
  const cond = reais((q.join(' | ').match(/Condomínio R\$\s*([\d.,]+)\s*\/m[eê]s/) || [])[1]);
  const iptuTxt = q.join(' | ').match(/IPTU R\$\s*([\d.,]+)\s*\/(ano|m[eê]s)/), iptu = iptuTxt ? reais(iptuTxt[1]) * (/ano/.test(iptuTxt[2]) ? 1 : 12) : 0;
  let priv = num(val('Área privativa')), total = num(val('Área total'));
  if (priv < 10) priv = total >= 10 ? total : 0;
  const titulo = ent(ap.name || '').trim(), descricao = ent(ap.description || '').replace(/\r/g, '').trim(), texto = titulo + ' ' + descricao;
  const casa = /^(Casa|Sobrado)/.test(tipo), terreno = /^Terreno/.test(tipo), apto = /^(Apartamento|Cobertura)/.test(tipo);
  if (apto && (priv && priv < 25 || /\b(st[uú]dio|kitnet|kitinete|loft|flat)\b/i.test(titulo + ' ' + descricao.slice(0, 200)))) return { fora: 'studio' };
  // diferenciais: os itens entre "Detalhes do imóvel e do condomínio" e "Características do Imóvel"
  const d1 = t.indexOf('Detalhes do imóvel e do condomínio'), d2 = t.indexOf('Características do Imóvel', d1);
  const difs = d1 > 0 ? t.slice(d1, d2 > d1 ? d2 : d1 + 3000).split(' | ').map(s => ent(s.trim())).filter(Boolean) : [];
  const kInf = difs.findIndex(s => /^Infraestrutura/.test(s));
  const doImovel = kInf >= 0 ? difs.slice(0, kInf) : difs, doCond = kInf >= 0 ? difs.slice(kInf) : [];
  const c1 = t.indexOf('Características do Imóvel'), c2 = t.indexOf('Observações:', c1);
  const car = c1 > 0 ? t.slice(c1, c2 > c1 ? c2 : c1 + 1500) : '';
  const empreend = ent((car.match(/Empreendimento:\s*([^|]+)/) || [])[1] || '').trim();
  const ano = +val('Ano de construção') || +((car.match(/Ano de construção:\s*(\d{4})/) || [])[1] || 0);
  const mob = /\bmobiliad[oa]\b/i.test(doImovel.join(' ') + ' ' + car) && !/semi/i.test(car), semi = /semi.?mobiliad/i.test(doImovel.join(' ') + ' ' + car);
  const planta = sit === 'lancamento' || /em constru/i.test(car) || ano > new Date().getFullYear();
  const fotos = [...new Set([].concat(ap.image || []).concat(html.match(/https:\/\/cdn\.vistahost\.com\.br\/[^"' )]+?\.(?:jpe?g|png|webp)/g) || []))];
  const rot = (l, mapa) => [...new Set(l.map(x => mapa[norm(x)]).filter(Boolean))];
  const qd = +val('Quartos') || 0, s = +val('Suítes') || 0;
  const i = {
    c: ref, t: tipo, cat: tslug, ti: titulo, b: bairro, ci: 'Curitiba',
    q: Math.max(qd, s), s, v: +val('Vagas') || 0,
    a: Math.round(terreno ? (total || priv) : priv), at: 0, aq: Math.round(terreno ? (total || priv) : priv),
    mo: mob ? 's' : semi ? 'm' : 'n', ob: planta ? 'p' : 'r', p: preco, f: fotos[0] || '', e: empreend,
    en, cp: '', bl: '', ref, u, du: ''
  };
  const detalhe = Object.assign({}, i, {
    cond: Math.round(cond), iptu: Math.round(iptu), bh: +val('Banheiros') || 0,
    ap: casa ? 0 : Math.round(priv), ac: casa ? Math.round(priv) : 0, atot: Math.round(total), apa: 0, mob, ano,
    itens: rot(doImovel, ITENS), condItens: rot(doCond, COND), descricao, fotos
  });
  return { i, detalhe, fora: '' };
}

// 1) a lista: o sitemap dos imóveis, só "à venda"
const sm = await pega(`${SITE}/sitemap-imoveis.xml`);
const urls = [...new Set([...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim()).filter(u => /\/imovel\/(pronto|lancamento)-.+-a-venda-.*\/ref-\d+\/?$/.test(u)))];
if (urls.length < 300) throw new Error('Lista de imóveis estranha: ' + urls.length);

await mkdir(DIR, { recursive: true });
let anterior = 0; try { anterior = JSON.parse(await readFile(OUT, 'utf8')).total || 0; } catch {}
const imoveis = [], fora = {}, vistos = new Set(); let falhas = 0;
// o que o próprio link já diz que fica de fora (studio, chácara, outra cidade no link) nem abre a página
const fila = urls.filter(u => {
  const m = u.match(/\/imovel\/(?:pronto|lancamento)-(.+?)-a-venda-(.*)\/ref-/); const tp = TIPO[m[1]];
  const motivo = tp === '' ? m[1] : !/(^|-)pr-curitiba-/.test(m[2]) && /-pr-/.test(m[2]) ? 'outra cidade' : '';
  if (motivo) fora[motivo] = (fora[motivo] || 0) + 1;
  return !motivo;
});
async function trabalhador() {
  while (fila.length) {
    const u = fila.shift();
    try {
      let r = null;
      for (let t = 1; t <= 3 && !r; t++) { const html = await pega(u); if (!html) break; r = ficha(html, u); if (!r) await espera(2500 * t); }
      if (!r) { fora['sem dados'] = (fora['sem dados'] || 0) + 1; continue; }
      if (r.fora) { fora[r.fora] = (fora[r.fora] || 0) + 1; continue; }
      if (vistos.has(r.i.c)) continue; vistos.add(r.i.c);
      await writeFile(new URL(r.i.c + '.json', DIR), JSON.stringify(r.detalhe));
      imoveis.push(r.i);
    } catch (e) { falhas++; }
    await espera(400);
  }
}
await Promise.all([trabalhador(), trabalhador()]);
if (imoveis.length < Math.max(250, anterior * 0.7)) throw new Error(`Importação incompleta: ${imoveis.length} (antes ${anterior}), falhas ${falhas}`);
const ativos = new Set(imoveis.map(i => i.c));
for (const f of await readdir(DIR)) if (f.endsWith('.json') && !ativos.has(f.replace('.json', ''))) await unlink(new URL(f, DIR));
imoveis.sort((a, b) => b.p - a.p);
await writeFile(OUT, JSON.stringify({ fonte: 'SYM Imóveis (symimoveis.com.br): imóveis à venda em Curitiba', atualizadoEm: new Date().toISOString(), total: imoveis.length, imoveis }));
const porTipo = {}; imoveis.forEach(i => { porTipo[i.t] = (porTipo[i.t] || 0) + 1; });
console.log(`Estoque da SYM: ${imoveis.length} imóveis (${urls.length} no sitemap, ${falhas} falhas). Fora:`, fora);
console.log('Por tipo:', porTipo);
console.log('na planta', imoveis.filter(i => i.ob === 'p').length, '| com número', imoveis.filter(i => /,\s*\d/.test(i.en)).length, '| sem bairro', imoveis.filter(i => !i.b).length, '| sem foto', imoveis.filter(i => !i.f).length, '| sem área', imoveis.filter(i => !i.aq).length);
