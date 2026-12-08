// Copia os imóveis à venda em Curitiba da Baum Haus Imóveis (baumhaus.com.br) para a Carteira, no mesmo formato das outras:
//  - dados/baumhaus.json          resumo (para o cruzamento com os clientes)
//  - dados/baumhaus/<codigo>.json detalhes + todas as fotos do anúncio (PDF, capa e descritivo)
// 01/12, pedido do Matheus ("coloca tbm"): tudo à venda em Curitiba (a região metropolitana e o litoral ficam fora).
// robots.txt: "Allow: /" e aponta o sitemap. Plataforma Moldsystems (msys, Next.js): lista = sitemaps/propertys.xml (só /imovel/venda/...
// e /imovel/venda-e-locacao/... de Curitiba); dados de cada imóvel no __NEXT_DATA__ da página (template.data.property): preço, condomínio,
// IPTU, rua, número, o endereço completo com o COMPLEMENTO ("..., 1306 A, Capão Raso, ..." / "Apto. 22, 2 º andar, Bloco 3"),
// características (ids traduzidos pela própria página em template.requests.allCharacteristics), texto e fotos (s3 msys-imob-baumhaus).
// Boa parte dos anúncios é da rede de parceiras da Baum Haus (código com sufixo: "AP0813-TIMF"): entram também, como na Habitec.
// Fora: studio, kitnet, loft, flat, rural/chácara e sem preço. Lançamento/obra entra como "na planta" (ob 'p').
// Roda à mão: node scripts/baumhaus-import.mjs
import { writeFile, readdir, unlink, mkdir, readFile } from 'node:fs/promises';
import { cofre, temComplemento } from './so-complemento.mjs';

const SITE = 'https://baumhaus.com.br';
const HEAD = { headers: { 'User-Agent': 'Mozilla/5.0 (CarteiraNickel)', 'Accept-Encoding': 'gzip' } };
const D = new URL('../dados/', import.meta.url);
const OUT = new URL('baumhaus.json', D), DIR = new URL('baumhaus/', D);
const espera = ms => new Promise(s => setTimeout(s, ms));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const arq = c => String(c).replace(/[^A-Za-z0-9_-]/g, '_');
const OBRA = /lan[çc]amento|em constru[çc][ãa]o|na planta|previs[ãa]o de entrega|entrega (prevista|para 20|em 20)|em obras|obras? em andamento/i;

// características (nome da própria página) → os mesmos rótulos das outras imobiliárias
const ITENS = {
  'churrasqueira': 'Churrasqueira', 'churrasqueiras': 'Churrasqueira', 'churrasqueira a gas': 'Churrasqueira', 'churrasqueira na varanda': 'Churrasqueira',
  'churrasqueira com forno de pizza': 'Churrasqueira', 'sacada com churrasqueira': 'Churrasqueira', 'lareira': 'Lareira', 'lareira a gas': 'Lareira', 'lareira ecologica': 'Lareira',
  'closets': 'Closet', 'sacada': 'Sacada', 'varanda': 'Sacada', 'varanda gourmet': 'Varanda gourmet', 'escritorio': 'Escritório', 'home office': 'Escritório',
  'quintal': 'Quintal', 'quintal com grama': 'Quintal', 'jardim': 'Jardim', 'despensas': 'Despensa', 'area de servico': 'Área de serviço', 'lavanderias': 'Área de serviço',
  'lavabos': 'Lavabo', 'ar condicionado': 'Ar-condicionado', 'copas': 'Copa', 'cozinha americana': 'Cozinha americana', 'deposito privativo': 'Depósito', 'depositos': 'Depósito'
};
const COND = {
  'portaria 24 hrs': 'Portaria 24h', 'vigilancia 24 horas': 'Vigilância 24h', 'seguranca 24 horas': 'Vigilância 24h', 'salao de festas': 'Salão de festas', 'academia': 'Academia',
  'espaco fitness': 'Academia', 'sala de ginastica': 'Academia', 'playground': 'Playground', 'brinquedoteca': 'Brinquedoteca', 'salao de jogos': 'Salão de jogos', 'sala de jogos': 'Salão de jogos',
  'quadra poliesportiva': 'Quadra poliesportiva', 'spa': 'Spa', 'cinema': 'Cinema', 'espaco gourmet': 'Espaço gourmet', 'salao gourmet': 'Espaço gourmet', 'pet place': 'Pet place',
  'coworking': 'Coworking', 'elevador social': 'Elevador', 'elevadores': 'Elevador', 'bicicletario': 'Bicicletário', 'gerador eletrico': 'Gerador', 'sauna': 'Sauna',
  'piscina': 'Piscina', 'piscina aquecida': 'Piscina', 'piscina coberta': 'Piscina', 'piscina coberta aquecida': 'Piscina', 'piscina climatizada': 'Piscina'
};

async function pega(url, tentativas = 3) {
  for (let t = 1; t <= tentativas; t++) {
    try { const r = await fetch(url, { ...HEAD, signal: AbortSignal.timeout(30000) }); if (r.ok) return await r.text(); if (r.status === 404 || r.status === 410) return ''; } catch (e) {}
    await espera(2000 * t);
  }
  throw new Error('Baum Haus não respondeu: ' + url);
}
const dados = html => { const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/); if (!m) return null; try { return JSON.parse(m[1]).props.initialProps.pageProps.template; } catch (e) { return null; } };

// nome do bairro com a grafia das outras imobiliárias
const GRAFIA = new Map();
{
  const conta = new Map();
  for (const f of await readdir(D)) {
    if (!f.endsWith('.json') || /^(baumhaus|repetidos|entradas|complementos|opcionais)/.test(f)) continue;
    try { for (const i of JSON.parse(await readFile(new URL(f, D), 'utf8')).imoveis || []) if (i.b) { const k = norm(i.b), c = conta.get(k) || {}; c[i.b] = (c[i.b] || 0) + 1; conta.set(k, c); } } catch (e) {}
  }
  for (const [k, c] of conta) GRAFIA.set(k, Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]);
}
const bairroDe = b => { const x = String(b || '').replace(/\s+/g, ' ').trim(); return GRAFIA.get(norm(x)) || x; };

// área: em TERRENO a página às vezes manda "2.65" querendo dizer 2.650 m² (terreno de R$ 3,7 mi); nos outros "19.00" é 19 m² mesmo
const area = (v, preco, terreno) => {
  let a = +String(v || '').replace(',', '.') || 0;
  if (terreno && a > 0 && a < 10 && /^\d\.\d{1,3}$/.test(String(v)) && preco / a > 50000) a = Math.round(a * 1000);
  return a < 10 ? 0 : a; // "1 m²" é cadastro errado
};
const ent = s => String(s || '').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&sup2;/g, '²');
const NUM = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6 };
// suítes quando a ficha não diz (a rede de parceiras quase nunca manda): "sendo 1 suíte", "3 suítes", "duas suítes"
const suitesDoTexto = (t, q) => { const m = norm(t).match(/\b(\d|um|uma|dois|duas|tres|quatro|cinco|seis)\s+(?:sao\s+)?suites?\b/); const n = m ? (+m[1] || NUM[m[1]] || 0) : 0; return n && (!q || n <= q) ? n : 0; };

// complemento: o que vem entre o número e o bairro no endereço completo ("Rua X, 6120, 1306 A, Capão Raso, ...") ou "Apto. 22, ... Bloco 3"
function unidade(p, chs) {
  const full = String(p.fullAddress || ''), num = String(p.numNumber || '').trim();
  let cp = String(chs[52] || '').trim(), bl = String(chs[54] || '').trim();
  const partes = full.split(',').map(s => s.trim());
  const kn = num ? partes.findIndex((s, k) => k > 0 && s === num) : -1, kb = partes.findIndex(s => norm(s) === norm(p.namDistrict));
  let txt = kn >= 0 && kb > kn ? partes.slice(kn + 1, kb).join(', ') : '';
  const fim = full.split(/CEP:?\s*[\d.-]+\s*,?/)[1] || ''; // "..., CEP: 82720-414, Apto. 22, 2 º andar, Bloco 3 - Residencial Imbuia II"
  if (!txt && fim) txt = fim.split(' - ')[0];
  if (!bl) { const b = txt.match(/\b(?:bloco|bl\.?|torre)\s*([A-Za-z]?\d+[A-Za-z]?|[A-Za-z])\b/i); if (b) bl = b[1]; }
  if (!cp) {
    const x = txt.replace(/\b(?:bloco|bl\.?|torre)\s*([A-Za-z]?\d+[A-Za-z]?|[A-Za-z])\b/i, ' ');
    const ap = x.match(/\b(?:ap(?:to|t|artamento)?|unidade|un|casas?|resid[êe]ncia|sobrados?|sob|sb|cobertura|sala|sl|conjunto|cj|loja|terreno|lote)\.?\s*:?\s*(?:n[º°o.]*\s*)?(\d+[A-Za-z]?)\b/i);
    const so = x.replace(/^[\s:,/-]+/, '').replace(/^n[º°o.]+\s*/i, '').match(/^(\d+)(?:\s?([A-Za-z]))?(?![º°\d])\b/);
    cp = ap ? ap[1] : so ? so[1] + (so[2] || '') : '';
  }
  if (/^0+$/.test(cp) || cp === num) cp = '';
  return { cp, bl, txt };
}

// 1) a lista: sitemap dos imóveis, só venda em Curitiba
const sm = await pega(`${SITE}/sitemaps/propertys.xml`);
const urls = [...new Set([...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim()).filter(u => /\/imovel\/venda(?:-e-locacao)?\/[^/]+\/curitiba\//.test(u)))];
if (urls.length < 300) throw new Error('Lista de imóveis estranha: ' + urls.length);

let NOMES = null; // id da característica → nome (vem em toda página)
function ficha(tpl, u) {
  const p = tpl && tpl.data && tpl.data.property; if (!p || !p.idtProperty) return null;
  if (!NOMES && tpl.requests && tpl.requests.allCharacteristics) NOMES = new Map(tpl.requests.allCharacteristics.map(x => [x.idtCharacteristics, x.desCharacteristics]));
  if (norm(p.namCity) !== 'curitiba') return { fora: 'outra cidade' };
  const chs = {}; let lista = []; try { lista = JSON.parse(p.jsonCharacteristics || '[]'); } catch (e) {}
  for (const x of lista) chs[x.characteristics.idtCharacteristics] = x.desInformation;
  const temCh = new Set(String(p.idtsCharacteristics || '').match(/\d+/g) || []);
  const nomes = [...new Set([...temCh, ...Object.keys(chs)])].map(id => NOMES && NOMES.get(+id)).filter(Boolean);
  const preco = p.flgHideValSaleSite ? 0 : Math.round(+p.valSales || 0);
  const cat = `${p.namCategory || ''}/${p.namSubCategory || ''}`, nc = norm(cat);
  const titulo = ent(p.desTitleSite).trim(), descricao = ent(p.desInformationSite).replace(/\r/g, '').trim(), texto = titulo + ' ' + descricao;
  const { cp, bl, txt } = unidade(p, chs);
  if (preco < 1000) return { fora: 'sem preço' };
  if (/rural|chacara|sitio|fazenda|haras/.test(nc)) return { fora: 'rural' };
  if (/studio|kitnet|kitinete|loft|flat/.test(nc)) return { fora: 'studio' };
  const cond = Math.round(+p.valCondominium || +chs[41] || 0);
  const emCond = !!chs[350] || temCh.has('350') || cond >= 100 || /condom[ií]nio/.test(nc) || /\bem condom[ií]nio\b|condom[ií]nio fechado/i.test(texto) || /\b(casas?|sobrados?)\s*\d/i.test(txt);
  let tipo;
  if (/^comercia|sala|conjunto|loja|galpao|predio|barracao|ponto/.test(nc)) tipo = 'Comercial';
  else if (/^terreno|lote/.test(nc)) tipo = /condom/.test(nc) || temCh.has('350') ? 'Terreno em condomínio' : 'Terreno';
  else if (/^casa|sobrado/.test(nc) || (/^apartamento/.test(nc) && /\b(casas?|sobrados?)\b/i.test(txt))) {
    const sob = /sobrado/.test(nc) || /sobrado/i.test(txt) || temCh.has('14');
    tipo = (sob ? 'Sobrado' : 'Casa') + (emCond ? ' em condomínio' : '');
  } else if (/cobertura/.test(nc)) tipo = 'Cobertura';
  else if (/garden/.test(nc)) tipo = 'Apartamento garden';
  else if (/^apartamento/.test(nc)) tipo = 'Apartamento';
  else return { fora: 'categoria ' + cat };
  const casa = /^(Casa|Sobrado)/.test(tipo), terreno = /^Terreno/.test(tipo), apto = /^(Apartamento|Cobertura)/.test(tipo);
  const priv = area(chs[279], preco, terreno), util = area(chs[95], preco, terreno), constr = area(chs[1], preco, terreno), total = area(chs[2], preco, terreno);
  let a = terreno ? (total || util || priv) : casa ? (constr || util || priv || total) : (priv || util || total);
  // "15.00" num terreno de R$ 13 mi é 15.000 m² (a página corta os milhares); R$ 60 mil/m² ou mais não existe em Curitiba
  if (a && a < 100 && preco / a > 60000 && (terreno || tipo === 'Comercial')) a *= 1000;
  if (apto && (a && a < 25 || /\b(st[uú]dio|kitnet|kitinete|loft|flat)\b/i.test(titulo + ' ' + descricao.slice(0, 200)))) return { fora: 'studio' };
  const ano = +chs[316] || 0;
  const pronto = /pronto para morar|im[óo]vel pronto|pronta entrega|j[áa] (?:est[áa] )?pronto/i.test(texto);
  const planta = ano > new Date().getFullYear() || (OBRA.test(texto) && !pronto);
  let fotos = []; try { fotos = JSON.parse(p.jsonPhotos || '[]').filter(f => !f.flgNotShowSite).map(f => f.urlPhoto).filter(Boolean); } catch (e) {}
  fotos = [...new Set(fotos)];
  const mob = /^sim$/i.test(String(chs[27] || '').trim()) || temCh.has('27') && !chs[27], semi = temCh.has('467') || !!chs[467];
  const rotulos = mapa => [...new Set(nomes.map(n => mapa[norm(n)]).filter(Boolean))];
  const rua = ent(p.namStreet).trim(), num = String(p.numNumber || '').trim();
  const q = Math.max(+chs[5] || +p.totalRooms || 0, +chs[6] || 0), s = +chs[6] || (terreno || tipo === 'Comercial' ? 0 : suitesDoTexto(texto, q));
  const i = {
    c: arq(p.idtProperty), t: tipo, cat, ti: titulo, b: bairroDe(p.namDistrict), ci: 'Curitiba',
    q, s, v: +chs[12] || +p.totalGarages || 0,
    a: Math.round(a), at: 0, aq: Math.round(a),
    mo: mob ? 's' : semi ? 'm' : 'n', ob: planta ? 'p' : 'r', p: preco, f: fotos[0] || '', e: ent(p.namCondominium).trim(),
    en: rua ? rua + (num && num !== '0' ? ', ' + num : '') : '', cp, bl, ref: String(p.idtProperty), u, du: ''
  };
  const detalhe = Object.assign({}, i, {
    cond, iptu: Math.round(+p.valIptu || (+p.valMonthIptu || 0) * 12), bh: +chs[176] || +chs[7] || 0,
    ap: casa ? 0 : Math.round(priv || util), ac: casa ? Math.round(constr || util) : 0, atot: Math.round(total), apa: 0, mob, ano,
    andar: +chs[53] || 0, itens: rotulos(ITENS), condItens: rotulos(COND), descricao, fotos
  });
  return { i, detalhe, fora: '' };
}

await mkdir(DIR, { recursive: true });
let anterior = 0; try { const a = JSON.parse(await readFile(OUT, 'utf8')); anterior = a.noSite || a.total || 0; } catch {}
const imoveis = [], fora = {}, cats = {}, doCofre = cofre('baumhaus'); let falhas = 0, lidos = 0; // lidos no site: mede se a importação veio inteira
const fila = urls.slice(), vistos = new Set();
async function trabalhador() {
  while (fila.length) {
    const u = fila.shift();
    try {
      let r = null;
      for (let t = 1; t <= 3 && !r; t++) { const html = await pega(u); if (!html) break; r = ficha(dados(html), u); if (!r) await espera(2500 * t); }
      if (!r) { fora['sem dados'] = (fora['sem dados'] || 0) + 1; continue; }
      if (r.fora) { fora[r.fora] = (fora[r.fora] || 0) + 1; continue; }
      if (vistos.has(r.i.c)) continue; vistos.add(r.i.c);
      cats[r.i.cat] = (cats[r.i.cat] || 0) + 1; lidos++;
      // 08/12 (pedido dele): só os anúncios COM complemento (o do site ou, vazio, o do cofre) — ver so-complemento.mjs
      const cp = String(r.i.cp || '').trim() || doCofre(r.i.c).cp;
      if (!temComplemento(cp)) { fora['sem complemento'] = (fora['sem complemento'] || 0) + 1; continue; }
      r.i.cp = r.detalhe.cp = cp;
      await writeFile(new URL(arq(r.i.c) + '.json', DIR), JSON.stringify(r.detalhe));
      imoveis.push(r.i);
    } catch (e) { falhas++; }
    await espera(400);
  }
}
await Promise.all([trabalhador(), trabalhador()]);
if (lidos < Math.max(250, anterior * 0.7)) throw new Error(`Importação incompleta: ${lidos} lidos no site (antes ${anterior}), falhas ${falhas}`);
// código com só letras, números, _ e - (é o nome do arquivo do detalhe; a Carteira busca por i.c)

const ativos = new Set(imoveis.map(i => i.c));
for (const f of await readdir(DIR)) if (f.endsWith('.json') && !ativos.has(f.replace('.json', ''))) await unlink(new URL(f, DIR));
imoveis.sort((a, b) => b.p - a.p);
await writeFile(OUT, JSON.stringify({ fonte: 'Baum Haus Imóveis (baumhaus.com.br): imóveis à venda em Curitiba', atualizadoEm: new Date().toISOString(), total: imoveis.length, noSite: lidos, imoveis }));
const porTipo = {}; imoveis.forEach(i => { porTipo[i.t] = (porTipo[i.t] || 0) + 1; });
console.log(`Estoque da Baum Haus: ${imoveis.length} imóveis (${urls.length} no sitemap, ${falhas} falhas). Fora:`, fora);
console.log('Por tipo:', porTipo, '\nCategorias do site:', cats);
console.log('na planta', imoveis.filter(i => i.ob === 'p').length, '| com número', imoveis.filter(i => /,\s*\d/.test(i.en)).length, '| com complemento', imoveis.filter(i => i.cp).length, '| com bloco', imoveis.filter(i => i.bl).length, '| sem foto', imoveis.filter(i => !i.f).length, '| sem área', imoveis.filter(i => !i.aq).length);
