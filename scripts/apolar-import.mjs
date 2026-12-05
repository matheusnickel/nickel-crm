// Copia os imóveis residenciais à venda em Curitiba do site da Apolar Imóveis (apolar.com.br) para a Carteira, no mesmo formato das outras:
//  - dados/apolar.json          resumo de todos os imóveis (para o cruzamento com os clientes)
//  - dados/apolar/<codigo>.json detalhes + todas as fotos do anúncio (PDF, capa e descritivo)
// 04/12, pedido do Matheus: "só no que aparece o complemento. Se não aparece o complemento, eu não quero" — ver so-complemento.mjs.
// O site (Vue) lê tudo de uma API pública (robots.txt: "Disallow:" vazio = tudo liberado): POST .../properties/search/main com o mesmo
// filtro da página "venda/curitiba?residencial" devolve o anúncio inteiro (complemento, áreas, fotos, descrição) de 100 em 100;
// as páginas seguintes vêm mandando só o scroll_id que a anterior devolveu.
// Fica de fora: vendido, lançamento (o "unidade" deles é um código, não o número do apto) e tudo sem complemento.
// Código = a referência da Apolar (200069); áreas: apto = área útil (privativa); casa = construída; terreno = área do terreno.
// Roda à mão: node scripts/apolar-import.mjs
import { writeFile, readdir, unlink, mkdir, readFile } from 'node:fs/promises';
import { cofre, temComplemento } from './so-complemento.mjs';

const API = 'https://uiyek91vqe.execute-api.us-east-1.amazonaws.com/prod/properties/search/main';
const HEAD = { 'Content-Type': 'application/json', Origin: 'https://www.apolar.com.br', Referer: 'https://www.apolar.com.br/', 'User-Agent': 'Mozilla/5.0 (CarteiraNickel)' };
const OUT = new URL('../dados/apolar.json', import.meta.url);
const DIR = new URL('../dados/apolar/', import.meta.url);

const espera = ms => new Promise(s => setTimeout(s, ms));
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const norm = s => slug(s).replace(/-/g, ' ');
const limpa = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const nomeProprio = s => String(s || '').toLowerCase().replace(/(^|[\s(/-])(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Dos|Das|E)\b/g, x => x.toLowerCase());

// "Apartamento", "Casa", "Sobrado", "Cobertura Duplex", "Garden", "Triplex"… → tipos da Carteira
function tipoCarteira(tipo, cond, cp) {
  const t = norm(tipo);
  if (/chacara|fazenda|sitio|haras|rural/.test(t)) return '';
  if (/sala|loja|predio|comercial|galpao|barracao|conjunto|ponto|hotel|industrial/.test(t)) return 'Comercial';
  if (/garden/.test(t)) return 'Apartamento garden';
  if (/cobertura/.test(t)) return 'Cobertura';
  // "Triplex"/"Duplex" da Apolar às vezes é sobrado ("sobrado 04", "casa 2")
  if (/duplex|triplex/.test(t) && /\b(sobr|sb|casa|resid)/i.test(cp)) return cond ? 'Sobrado em condomínio' : 'Sobrado';
  if (/apartamento|studio|loft|flat|kitnet|duplex|triplex/.test(t)) return 'Apartamento';
  if (/terreno|lote/.test(t)) return cond ? 'Terreno em condomínio' : 'Terreno';
  if (/sobrado/.test(t)) return cond ? 'Sobrado em condomínio' : 'Sobrado';
  if (/casa|residencia/.test(t)) return cond ? 'Casa em condomínio' : 'Casa';
  return '';
}
// campos sim/não da Apolar → os mesmos rótulos da J8
const DO_IMOVEL = { Closet: 'Closet', Escritorio: 'Escritório', Lavabo: 'Lavabo', Sacada: 'Sacada', Terraco: 'Terraço', Mezanino: 'Mezanino', Edicula: 'Edícula',
  Quintal: 'Quintal', Jardim: 'Jardim', SacadacomChurrasqueira: 'Churrasqueira', Deck: 'Deck', Biblioteca: 'Biblioteca', Sotao: 'Sótão' };
const DO_COND = { Academia: 'Academia', Piscina: 'Piscina', Playground: 'Playground', SalaoFestas: 'Salão de festas', SalaoJogos: 'Salão de jogos', Sauna: 'Sauna',
  QuadraTenis: 'Quadra de tênis', QuadraPoliesportiva: 'Quadra poliesportiva', Cinema: 'Cinema', Brinquedoteca: 'Brinquedoteca', EspacoGourmet: 'Espaço gourmet',
  Spa: 'Spa', EspacoPet: 'Pet place' };
const FEAT = { 'churrasqueira': 'Churrasqueira', 'academia': 'Academia', 'piscina': 'Piscina', 'salao de festas': 'Salão de festas', 'playground': 'Playground',
  'brinquedoteca': 'Brinquedoteca', 'sauna': 'Sauna', 'spa': 'Spa', 'portaria': 'Portaria 24h', 'espaco gourmet': 'Espaço gourmet', 'salao de jogos': 'Salão de jogos' };
const marcados = (d, mapa) => Object.keys(mapa).filter(k => +d[k] === 1).map(k => mapa[k]);

async function pagina(corpo, tentativas = 4) {
  for (let t = 1; t <= tentativas; t++) {
    try {
      const r = await fetch(API, { method: 'POST', headers: HEAD, body: JSON.stringify(corpo) });
      if (r.ok) { const j = await r.json(); if (j && j.success !== false) return j; }
    } catch (e) {}
    await espera(3000 * t);
  }
  throw new Error('Apolar não respondeu');
}

// 1) a lista inteira (mesmo filtro da página venda/curitiba?residencial)
const FILTRO = { business: 'Vendas', business_subfilter: 'Residencial', reference: '', city: 'Curitiba', country: 'Brasil', district: [], property_type: [],
  property_type_combo: [], bedrooms: [], garage: [], bathrooms: [], price_max: 'R$ 0,00', price_min: 'R$ 0,00', area_max: '0,00 m²', area_min: '0,00 m²',
  address: null, address_number: null, open_search: '', in_condominium: false, include_condominium_price: false, conveniences: [], recreation: [], facilities: [],
  rooms: [], idLoja: null, residencial: null, use_scroll: true, showStoreImmobiles: true, order: 'price_desc', size: 100, price: [0, 0], area: [0, 0] };
const todos = [];
let j = await pagina(FILTRO);
const totalSite = +j.total || 0;
for (let n = 0; n < 200; n++) {
  const lote = j.data || [];
  if (!lote.length) break;
  todos.push(...lote);
  if (todos.length >= totalSite || !j.scroll_id) break;
  await espera(600);
  j = await pagina({ scroll_id: j.scroll_id });
}
if (todos.length < Math.max(500, totalSite * 0.9)) throw new Error(`Lista incompleta: ${todos.length} de ${totalSite}`);

// 2) a ficha de cada imóvel
function ficha(d) {
  const c = String(d.referencia || '').trim();
  const cpSite = limpa(d.complemento);
  const cond = d.condominiofechado === 'S' || (d.tipo_list || []).some(x => /condom/i.test(x));
  const t = tipoCarteira(d.tipo, cond, cpSite);
  const casa = /^(Casa|Sobrado)/.test(t), terreno = /^Terreno/.test(t);
  const util = +d.area_util || 0, met = +d.metragem || 0, atot = +d.area_total || 0, terr = +d.areaterreno || 0;
  const ap = terreno ? 0 : casa ? (met || util) : (util || met);
  const aterr = casa || terreno ? (terr >= 20 ? terr : terreno ? (util || atot) : 0) : 0;
  const fotos = ((d.popup_fotos && d.popup_fotos.Foto) || []).slice()
    .sort((a, b) => (+(b.Principal || [0])[0] - +(a.Principal || [0])[0]) || (+(a.ORDEM || [0])[0] - +(b.ORDEM || [0])[0]))
    .map(f => (f.URLArquivo || [])[0]).filter(Boolean);
  // "semfoto.jpg" é a imagem genérica "sem foto" da Apolar (anúncio sem foto no site): não entra como foto do imóvel
  const semFoto = u => /semfoto/i.test(u || '');
  const unicas = [...new Set(fotos)].filter(u => !semFoto(u));
  if (d.foto_principal && !semFoto(d.foto_principal) && !unicas.length) unicas.push(d.foto_principal);
  const anoAtual = new Date().getFullYear(), idade = +d.idade || 0;
  const ano = idade > 1900 ? idade : idade > 0 ? anoAtual - idade : 0;
  const feats = (d.features || []).map(x => FEAT[norm(x)]).filter(Boolean);
  const itens = [...new Set(marcados(d, DO_IMOVEL).concat(!cond && (casa || terreno) ? marcados(d, { Piscina: 'Piscina', Churrasqueira: 'Churrasqueira', EspacoGourmet: 'Espaço gourmet' }) : []))];
  const condItens = cond || !(casa || terreno) ? [...new Set(marcados(d, DO_COND).concat(feats))] : [];
  const mob = +d.MobiliadoVenda === 1 || /^sim/i.test(d.MobiliadoCombo || '');
  const bairro = limpa(d.bairro), fin = slug(d.finalidade).replace(/-/g, '') || 'residencial';
  const i = {
    c, t, cat: nomeProprio(d.tipo), ti: `${limpa(d.tipo)} em ${bairro}`,
    b: bairro, ci: limpa(d.cidade),
    q: +d.dormitorios || +d.Quartos || 0, s: +d.suites || 0, v: +d.garagem || 0,
    a: Math.round(terreno ? aterr : (ap || atot)), at: Math.round(aterr),
    aq: Math.round(terreno ? aterr : ap), // área da conta: privativa/construída; terreno = terreno; nunca a total
    mo: mob ? 's' : 'n', ob: ano > anoAtual ? 'p' : 'r',
    p: Math.round(+d.valorvenda || +d.valor_considerado || 0),
    f: unicas[0] || '', e: limpa(d.condominio),
    en: [limpa(d.endereco), limpa(d.numero)].filter(Boolean).join(', '), cp: cpSite, bl: '', ref: c,
    u: `https://www.apolar.com.br/venda/curitiba/${slug(bairro)}/venda-${fin}-${slug(d.tipo)}-curitiba-${slug(bairro)}-${c}`, du: ''
  };
  const detalhe = Object.assign({}, i, {
    cond: Math.round(+d.vlrcondominio || 0), iptu: Math.round(+d.iptu || 0), bh: +d.banheiro || 0,
    ap, atot, ac: casa ? ap : 0, apa: 0, mob, ano, itens, condItens,
    descricao: String(d.descricao || '').replace(/\r/g, '').trim(), fotos: unicas
  });
  return { i, detalhe };
}

await mkdir(DIR, { recursive: true });
let anterior = 0;
try { const a = JSON.parse(await readFile(OUT, 'utf8')); anterior = a.noSite || a.total || 0; } catch {}
const imoveis = [], semTipo = {}, fora = {}, vistos = new Set(), doCofre = cofre('apolar'), semComp = [];
let lidos = 0;
for (const d of todos) {
  const conta = k => { fora[k] = (fora[k] || 0) + 1; };
  if (norm(d.cidade) !== 'curitiba') { conta(d.cidade || '?'); continue; }
  if (d.transacao !== 'Vendas') { conta(d.transacao || '?'); continue; }
  if (!/dispon/i.test(d.situacao || '')) { conta(d.situacao || '?'); continue; }
  const { i, detalhe } = ficha(d);
  if (!i.c || vistos.has(i.c)) continue;
  vistos.add(i.c);
  if (!i.t) { semTipo[i.cat || '?'] = (semTipo[i.cat || '?'] || 0) + 1; continue; }
  if (!i.p) { conta('sem preço'); continue; }
  if (/jazigo|cemit[eé]rio|t[uú]mulo/i.test(`${i.cp} ${d.tipo} ${String(d.descricao || '').slice(0, 300)}`)) { conta('jazigo'); continue; } // "terreno" de cemitério
  lidos++;
  if (!detalhe.fotos.length) { conta('sem foto no site'); continue; } // 05/12 (pedido dele): anúncio sem foto não entra
  const k = doCofre(i.c), cp = i.cp || k.cp;
  if (!temComplemento(cp)) { semComp.push(`${i.c} ${i.t} (${cp || 'vazio'})`); continue; } // sem complemento: não entra
  i.cp = detalhe.cp = cp; if (!i.bl && k.bl) i.bl = detalhe.bl = k.bl;
  await writeFile(new URL(i.c + '.json', DIR), JSON.stringify(detalhe));
  imoveis.push(i);
}

if (lidos < Math.max(300, anterior * 0.8)) throw new Error(`Importação incompleta: ${lidos} lidos no site (antes ${anterior})`);
const ativos = new Set(imoveis.map(i => i.c));
for (const f of await readdir(DIR)) if (f.endsWith('.json') && !ativos.has(f.replace('.json', ''))) await unlink(new URL(f, DIR));
imoveis.sort((a, b) => b.p - a.p);
await writeFile(OUT, JSON.stringify({ fonte: 'Apolar Imóveis (apolar.com.br, residenciais à venda em Curitiba)', atualizadoEm: new Date().toISOString(), total: imoveis.length, noSite: lidos, imoveis }));
console.log(`Estoque da Apolar: ${imoveis.length} imóveis COM complemento (${lidos} à venda em Curitiba; ${semComp.length} sem complemento ficaram fora; ${todos.length} de ${totalSite} na busca). Fora:`, fora);
if (Object.keys(semTipo).length) console.log('Tipos fora da Carteira:', semTipo);
const porTipo = {}; imoveis.forEach(i => { porTipo[i.t] = (porTipo[i.t] || 0) + 1; });
console.log('Por tipo:', porTipo);
console.log(`com número ${imoveis.filter(i => /,\s*\S+$/.test(i.en)).length} | com condomínio ${imoveis.filter(i => i.e).length} | sem foto ${imoveis.filter(i => !i.f).length} | sem área ${imoveis.filter(i => !i.aq).length}`);
console.log('Exemplos sem complemento:', semComp.slice(0, 25).join(' · '));
