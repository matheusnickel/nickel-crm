// Copia os imóveis à venda em Curitiba da Úniko Imóveis (unikoimoveis.com.br) para a Carteira, no mesmo formato das outras:
//  - dados/uniko.json          resumo (para o cruzamento com os clientes)
//  - dados/uniko/<codigo>.json detalhes + todas as fotos do anúncio (PDF, capa e descritivo)
// 01/12, pedido do Matheus ("traz eles pra nós tbm"): o site inteiro de Curitiba (a Úniko também tem Belo Horizonte, que não entra).
// O site (Next.js, dados do sistema Vista) não tem robots.txt nem sitemap: a lista vem das páginas /imoveis?finalidade=comprar&city=curitiba
// (9 por página) e os dados de cada imóvel da página /imovel/<código>, que já traz tudo no próprio HTML: preço, áreas, vagas, suítes,
// condomínio, IPTU, rua, número, o COMPLEMENTO, características, infraestrutura e as fotos (cdn.vistahost.com.br, como o site mostra).
// Entram: apartamento, garden, cobertura, casa, sobrado, terreno e comercial. Lançamento entra como "na planta" (ob 'p'), como J8 e Gonçalves.
// Ficam de fora: studio, loft, flat, as páginas de "Empreendimento" (o prédio inteiro, sem preço), Built to Suit e quem está sem preço
// ("Breve lançamento" com R$ 0,10).
// Roda à mão: node scripts/uniko-import.mjs
import { writeFile, readdir, unlink, mkdir, readFile } from 'node:fs/promises';
import { cofre, temComplemento } from './so-complemento.mjs';

const SITE = 'https://www.unikoimoveis.com.br';
const HEAD = { headers: { 'User-Agent': 'Mozilla/5.0 (CarteiraNickel)', 'Accept-Encoding': 'gzip' } };
const D = new URL('../dados/', import.meta.url);
const OUT = new URL('uniko.json', D), DIR = new URL('uniko/', D);
const espera = ms => new Promise(s => setTimeout(s, ms));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const n = s => +String(s || '').replace(',', '.') || 0;

// categoria do site → tipo da Carteira ('' = fica de fora)
const TIPO = {
  'apartamento': 'Apartamento', 'apartamento duplex': 'Apartamento', 'apartamento com area privativa': 'Apartamento garden', 'garden': 'Apartamento garden',
  'cobertura': 'Cobertura', 'cobertura duplex': 'Cobertura',
  'casa': 'Casa', 'casa em condominio': 'Casa em condomínio', 'sobrado': 'Sobrado', 'sobrado em condominio fechado': 'Sobrado em condomínio', 'sobrado em condominio': 'Sobrado em condomínio',
  'terreno': 'Terreno', 'lote em condominio': 'Terreno em condomínio',
  'salas conjuntos': 'Comercial', 'loja': 'Comercial', 'casa comercial': 'Comercial', 'terreno comercial': 'Comercial', 'predio comercial': 'Comercial',
  'ponto comercial': 'Comercial', 'consultorio': 'Comercial', 'galpao industrial': 'Comercial'
};
// "Caracteristicas" e "InfraEstrutura" do Vista → os mesmos rótulos das outras imobiliárias
const ITENS = {
  'Churrasqueira': 'Churrasqueira', 'Sacada Com Churrasqueira': 'Churrasqueira', 'Lareira': 'Lareira', 'Closet': 'Closet', 'Sacada': 'Sacada', 'Varanda': 'Sacada',
  'Varanda Gourmet': 'Varanda gourmet', 'Escritorio': 'Escritório', 'Quintal': 'Quintal', 'Jardim Privativo': 'Jardim', 'Despensa': 'Despensa', 'Area Servico': 'Área de serviço',
  'Sauna': 'Sauna', 'Piscina': 'Piscina', 'Lavabo': 'Lavabo', 'Ar Condicionado': 'Ar-condicionado', 'Ar Central': 'Ar-condicionado', 'Copa': 'Copa', 'Cozinha Americana': 'Cozinha americana'
};
const COND = {
  'Portaria24 Hrs': 'Portaria 24h', 'Salao Festas': 'Salão de festas', 'Sala Fitness': 'Academia', 'Academia': 'Academia', 'Playground': 'Playground', 'Brinquedoteca': 'Brinquedoteca',
  'Salao Jogos': 'Salão de jogos', 'Quadra Esportes': 'Quadra poliesportiva', 'Quadra Poliesportiva': 'Quadra poliesportiva', 'Spa': 'Spa', 'Cinema': 'Cinema',
  'Piscina Coletiva': 'Piscina', 'Piscina Aquecida': 'Piscina', 'Piscina': 'Piscina', 'Espaco Gourmet': 'Espaço gourmet', 'Pet Place': 'Pet place', 'Espaco Pet': 'Pet place',
  'Coworking': 'Coworking', 'Elevador': 'Elevador', 'Bicicletario': 'Bicicletário', 'Gerador': 'Gerador', 'Churrasqueira Condominio': 'Churrasqueira coletiva', 'Sauna': 'Sauna'
};
const sim = (o, k) => o && o[k] && !/^(nao|não|0)$/i.test(String(o[k]).trim());
const rotulos = (o, mapa) => [...new Set(Object.keys(mapa).filter(k => sim(o, k)).map(k => mapa[k]))];

// o HTML do Next traz os dados em pedaços (self.__next_f.push): junta tudo num texto só
const rsc = html => { let t = ''; for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) t += JSON.parse('"' + m[1] + '"'); return t; };
// todos os objetos { ... } do texto que contêm a chave (ex.: "Codigo":"UNK4505")
function objetos(t, chave) {
  const out = []; let p = 0;
  while ((p = t.indexOf(chave, p)) >= 0) {
    let st = p, d = 0; for (; st >= 0; st--) { if (t[st] === '}') d++; if (t[st] === '{') { if (!d) break; d--; } }
    let e = st, str = false; d = 0;
    for (; e < t.length; e++) { const ch = t[e]; if (str) { if (ch === '\\') e++; else if (ch === '"') str = false; continue; } if (ch === '"') str = true; else if (ch === '{') d++; else if (ch === '}') { d--; if (!d) break; } }
    try { out.push(JSON.parse(t.slice(st, e + 1))); } catch (x) {}
    p = e + 1;
  }
  return out;
}
// texto longo guardado à parte ("DescricaoWeb":"$38" → a linha "38:T5ec,<texto de 0x5ec bytes>")
function textoRef(t, v) {
  const m = String(v || '').match(/^\$(\w+)$/); if (!m) return String(v || '');
  const k = t.startsWith(m[1] + ':T') ? 0 : t.indexOf('\n' + m[1] + ':T') + 1; if (k <= 0 && !t.startsWith(m[1] + ':T')) return '';
  const r = t.slice(k).match(/^\w+:T([0-9a-f]+),/); if (!r) return '';
  return Buffer.from(t.slice(k + r[0].length, k + r[0].length + parseInt(r[1], 16)), 'utf8').subarray(0, parseInt(r[1], 16)).toString('utf8');
}

async function pega(url, tentativas = 3) {
  for (let t = 1; t <= tentativas; t++) {
    try { const r = await fetch(url, HEAD); if (r.ok) return await r.text(); if (r.status === 404 || r.status === 410) return ''; } catch (e) {}
    await espera(2000 * t);
  }
  throw new Error('Úniko não respondeu: ' + url);
}

// nome do bairro com a grafia das outras imobiliárias ("Agua Verde" → "Água Verde", "Novo mundo" → "Novo Mundo")
const GRAFIA = new Map();
{
  const conta = new Map();
  for (const f of await readdir(D)) {
    if (!f.endsWith('.json') || /^(uniko|repetidos|entradas|complementos|opcionais)/.test(f)) continue;
    try { for (const i of JSON.parse(await readFile(new URL(f, D), 'utf8')).imoveis || []) if (i.b) { const k = norm(i.b), c = conta.get(k) || {}; c[i.b] = (c[i.b] || 0) + 1; conta.set(k, c); } } catch (e) {}
  }
  for (const [k, c] of conta) GRAFIA.set(k, Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]);
}
const bairroDe = b => { const x = String(b || '').replace(/\s+/g, ' ').trim(); return GRAFIA.get(norm(x)) || x.replace(/(^|\s)(\p{Ll})/gu, (m, a, l) => a + l.toUpperCase()); };

// 1) a lista
const lista = new Map(); let total = 0;
for (let p = 1; p < 400; p++) {
  const t = rsc(await pega(`${SITE}/imoveis?finalidade=comprar&city=curitiba&page=${p}`));
  total = +(t.match(/"total":(\d+)/) || [])[1] || total;
  const l = objetos(t, '"Codigo":"').filter(o => o.Codigo && o.ValorVenda !== undefined);
  l.forEach(o => lista.set(o.Codigo, o));
  if (!l.length || p * 9 >= total) break;
  await espera(300);
}
if (lista.size < 300 || lista.size < total * 0.9) throw new Error(`Lista de imóveis estranha: ${lista.size} de ${total}`);

// 2) a página de cada imóvel
function ficha(t, c, L = {}) {
  const o = objetos(t, `"Codigo":"${c}"`).find(x => x.Caracteristicas || x.Foto); if (!o) return null;
  if (norm(o.Cidade) !== 'curitiba') return { fora: 'outra cidade' };
  const cat = String(o.Categoria || '').trim(), car = o.Caracteristicas || {}, inf = o.InfraEstrutura || {};
  let tipo = TIPO[norm(cat)];
  if (tipo === undefined) return { fora: 'categoria ' + cat };
  const p = Math.round(n(o.ValorVenda)); if (p < 1000) return { fora: 'sem preço' };
  const titulo = String(o.TituloSite || '').trim(), descricao = textoRef(t, o.DescricaoWeb).replace(/\r/g, '').trim();
  const texto = titulo + ' ' + descricao;
  let priv = n(o.AreaPrivativa); const tot = n(o.AreaTotal); if (priv < 10) priv = tot;
  const casa = /^(Casa|Sobrado)/.test(tipo), apto = /^(Apartamento|Cobertura)/.test(tipo);
  if (apto && (priv && priv < 25 || /\b(st[uú]dio|kitnet|kitinete|loft|flat)\b/i.test(titulo + ' ' + descricao.slice(0, 200)))) return { fora: 'studio' };
  // casa/sobrado/terreno "de rua" que na verdade é de condomínio fechado (o próprio Vista marca, ou o anúncio diz)
  const emCond = sim(inf, 'Condominio Fechado') || /\bem condom[ií]nio\b|condom[ií]nio fechado/i.test(texto);
  if (tipo === 'Casa' && emCond && !/\bde rua\b/i.test(texto)) tipo = 'Casa em condomínio';
  if (tipo === 'Sobrado' && emCond && !/\bde rua\b/i.test(texto)) tipo = 'Sobrado em condomínio';
  if (tipo === 'Terreno' && emCond) tipo = 'Terreno em condomínio';
  const terreno = /^Terreno/.test(tipo);
  // lançamento: "na planta", menos quando a entrega prevista já passou
  const hoje = new Date().toISOString().slice(0, 10), ent = /^\d{4}-\d{2}-\d{2}$/.test(o.DataEntrega) && o.DataEntrega !== '0000-00-00' ? o.DataEntrega : '';
  // o "Lancamento" só vem na lista (a página do imóvel não traz); a data de entrega, quando tem, manda
  const ent2 = ent || (/^\d{4}-\d{2}-\d{2}$/.test(L.DataEntrega) && L.DataEntrega !== '0000-00-00' ? L.DataEntrega : '');
  const planta = ent2 ? ent2 > hoje : /^sim$/i.test(o.Lancamento || L.Lancamento);
  const fotos = [...new Set((o.Foto || []).slice().sort((a, b) => n(a.Ordem) - n(b.Ordem)).map(f => f.Foto || f.FotoOriginal).filter(Boolean))];
  if (!fotos.length && o.FotoDestaque) fotos.push(o.FotoDestaque);
  const mob = sim(car, 'Mobiliado'), semi = sim(car, 'Semi Mobiliado');
  const rua = String(o.Endereco || '').replace(/\s+/g, ' ').trim(), num = String(o.Numero || '').trim();
  const cp = String(o.Complemento || '').replace(/\s+/g, ' ').trim();
  const i = {
    c, t: tipo, cat, ti: titulo, b: bairroDe(o.Bairro || o.BairroComercial), ci: 'Curitiba',
    q: Math.max(+o.Dormitorios || 0, +o.Suites || 0), s: +o.Suites || 0, v: +o.Vagas || 0,
    a: Math.round(terreno ? (tot || priv) : priv), at: 0, aq: Math.round(terreno ? (tot || priv) : priv),
    mo: mob ? 's' : semi ? 'm' : 'n', ob: planta ? 'p' : 'r', p, f: fotos[0] || '',
    e: String(o.Empreendimento || '').replace(/\s*-\s*breve lan[çc]amento.*$/i, '').trim(),
    en: rua ? rua + (num && num !== '0' ? ', ' + num : '') : '', cp: cp === '0' ? '' : cp, bl: '', ref: c, u: `${SITE}/imovel/${c}`, du: ''
  };
  const itens = rotulos(car, ITENS), condItens = rotulos(inf, COND);
  const detalhe = Object.assign({}, i, {
    cond: Math.round(n(o.ValorCondominio)), iptu: Math.round(n(o.ValorIptu)), bh: +o.TotalBanheiros || 0,
    ap: casa ? 0 : Math.round(priv), ac: casa ? Math.round(priv) : 0, atot: Math.round(tot), apa: +car['Aptos Andar'] || 0, mob, ano: ent ? +ent.slice(0, 4) : 0,
    itens, condItens, descricao, fotos
  });
  return { i, detalhe, fora: '' };
}

await mkdir(DIR, { recursive: true });
let anterior = 0; try { const a = JSON.parse(await readFile(OUT, 'utf8')); anterior = a.noSite || a.total || 0; } catch {}
let lidos = 0; // lidos no site (antes de tirar os de 1 foto): é o que mede se a importação veio inteira
const imoveis = [], fora = {}, doCofre = cofre('uniko'); let falhas = 0;
// o que a lista já diz que fica de fora nem abre a página
const fila = [...lista.values()].filter(o => {
  const motivo = TIPO[norm(o.Categoria)] === undefined ? 'categoria ' + o.Categoria : n(o.ValorVenda) < 1000 ? 'sem preço' : '';
  if (motivo) fora[motivo] = (fora[motivo] || 0) + 1;
  return !motivo;
}).map(o => o.Codigo);
async function trabalhador() {
  while (fila.length) {
    const c = fila.shift();
    try {
      let r = null;
      for (let t = 1; t <= 3 && !r; t++) { const html = await pega(`${SITE}/imovel/${c}`); if (!html) break; r = ficha(rsc(html), c, lista.get(c)); if (!r) await espera(2500 * t); }
      if (!r) { fora['sem dados'] = (fora['sem dados'] || 0) + 1; continue; }
      if (r.fora) { fora[r.fora] = (fora[r.fora] || 0) + 1; continue; }
      lidos++;
      // 05/12 (pedido dele): anúncio com 1 foto só (o site da Úniko só tem a capa) ou nenhuma não entra na Carteira
      if ((r.detalhe.fotos || []).length <= 1) { fora['1 foto ou nenhuma'] = (fora['1 foto ou nenhuma'] || 0) + 1; continue; }
      // 08/12 (pedido dele): só os anúncios COM complemento (o do site ou, vazio, o do cofre) — ver so-complemento.mjs
      const cp = String(r.i.cp || '').trim() || doCofre(c).cp;
      if (!temComplemento(cp)) { fora['sem complemento'] = (fora['sem complemento'] || 0) + 1; continue; }
      r.i.cp = r.detalhe.cp = cp;
      await writeFile(new URL(c + '.json', DIR), JSON.stringify(r.detalhe));
      imoveis.push(r.i);
    } catch (e) { falhas++; }
    await espera(400);
  }
}
await Promise.all([trabalhador(), trabalhador()]);
if (lidos < Math.max(300, anterior * 0.7)) throw new Error(`Importação incompleta: ${lidos} lidos no site (antes ${anterior}), falhas ${falhas}`);
const ativos = new Set(imoveis.map(i => i.c));
for (const f of await readdir(DIR)) if (f.endsWith('.json') && !ativos.has(f.replace('.json', ''))) await unlink(new URL(f, DIR));
imoveis.sort((a, b) => b.p - a.p);
await writeFile(OUT, JSON.stringify({ fonte: 'Úniko Imóveis (unikoimoveis.com.br): imóveis à venda em Curitiba', atualizadoEm: new Date().toISOString(), total: imoveis.length, noSite: lidos, imoveis }));
const porTipo = {}; imoveis.forEach(i => { porTipo[i.t] = (porTipo[i.t] || 0) + 1; });
console.log(`Estoque da Úniko: ${imoveis.length} imóveis (${lista.size} na lista, ${falhas} falhas). Fora:`, fora);
console.log('Por tipo:', porTipo);
console.log('na planta', imoveis.filter(i => i.ob === 'p').length, '| com número', imoveis.filter(i => /,\s*\d/.test(i.en)).length, '| com complemento', imoveis.filter(i => i.cp).length, '| sem foto', imoveis.filter(i => !i.f).length, '| sem área', imoveis.filter(i => !i.aq).length);
