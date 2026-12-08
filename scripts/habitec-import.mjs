// Copia uma SELEÇÃO dos imóveis prontos à venda da Habitec Imóveis (habitec.com.br) para a Carteira, no mesmo formato das outras:
//  - dados/habitec.json          resumo (para o cruzamento com os clientes)
//  - dados/habitec/<codigo>.json detalhes + todas as fotos do anúncio (PDF, capa e descritivo)
// 29/11, pedido do Matheus: não é o site inteiro, só
//  - APARTAMENTOS (e cobertura, garden, duplex) prontos no Centro, Rebouças, Bigorrilho, Batel, Mercês, Água Verde, Portão e Vista Alegre;
//  - CASAS e SOBRADOS (de rua e em condomínio) no Campo Comprido, na região do Santa Quitéria e do Portão, no Santo Inácio e no Vista Alegre.
//    (no 1º pedido eram só as de condomínio; no mesmo dia ele liberou as de rua também)
// Kitnet, studio, loft e flat ficam de fora ("tudo apartamentos"). Para mudar a seleção: APTO_BAIRROS e CASA_BAIRROS abaixo.
// robots.txt da Habitec: Allow / ("ai-input=yes"); proíbe /api, *.json, /ficha/, /print/ e as buscas com filtro (?referencia=, ?texto=...),
// que não são usados. 03/12: o site novo tirou os /llms/curitiba-<bairro>.txt; a lista vem do mapa do site (sitemap-imoveis-N.xml), o resto
// da página de cada imóvel, que não traz mais número nem complemento (fica o da atualização anterior). Antes: a lista vinha dos arquivos (/llms/...) e os
// dados da página de cada imóvel (/imovel/...): ld+json, a ficha "Características", a linha "Localização" e a galeria (imovel-fotos-data).
// O site mostra rua, número e o COMPLEMENTO ("Rua X, 1013 - AP 702"). Vários anúncios são da rede de parceiras da Habitec (código
// com -BG, -RZ...): entram também, com o código deles em `ref`. Fotos com a marca d'água que o site põe (não se mexe nisso).
// Casa: vira "em condomínio" se o anúncio é "Casa em Condomínio" ou se tem condomínio (nome do condomínio na ficha ou taxa de R$ 100 ou mais).
// Pronto: fora "Em construção"/"Na planta", ano de construção no futuro e quem fala em lançamento, obra ou entrega futura.
// Roda à mão: node scripts/habitec-import.mjs
import { writeFile, readdir, unlink, mkdir, readFile } from 'node:fs/promises';
import { cofre, temComplemento } from './so-complemento.mjs';

const SITE = 'https://habitec.com.br';
const HEAD = { headers: { 'User-Agent': 'Mozilla/5.0 (CarteiraNickel)', 'Accept-Encoding': 'gzip' } };
const OUT = new URL('../dados/habitec.json', import.meta.url);
const DIR = new URL('../dados/habitec/', import.meta.url);
const APTO_BAIRROS = ['centro', 'reboucas', 'bigorrilho', 'batel', 'merces', 'agua_verde', 'portao', 'vista_alegre'];
const CASA_BAIRROS = ['campo_comprido', 'santa_quiteria', 'portao', 'vila_izabel', 'seminario', 'guaira', 'fazendinha', 'novo_mundo', 'lindoia', 'santo_inacio', 'vista_alegre'];
const APTO = /^(Apartamento|Apartamento Garden|Apartamento Duplex|Cobertura)$/, CASA = /^(Casa|Sobrado|Casa em Condom[ií]nio|Sobrado em Condom[ií]nio)$/;
const espera = ms => new Promise(s => setTimeout(s, ms));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ent = s => String(s || '').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const reais = s => +String(s || '').replace(/[^\d,]/g, '').replace(',', '.') || 0;
const m2 = s => +String(s || '').replace(/[^\d,.]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.') || 0;
const OBRA = /lan[çc]amento|em constru[çc][ãa]o|na planta|previs[ãa]o de entrega|entrega (prevista|para 20|em 20)|em obras|obras? em andamento/i;

// os opcionais do anúncio → os mesmos rótulos das outras imobiliárias
const ITENS = {
  'churrasq privativa': 'Churrasqueira', 'churrasqueira priv': 'Churrasqueira', 'lareira': 'Lareira', 'closet': 'Closet', 'varanda gourmet': 'Varanda gourmet', 'sacadas': 'Sacada',
  'varanda': 'Sacada', 'escritorio home office': 'Escritório', 'sala de escritorio': 'Escritório', 'quintal': 'Quintal', 'jardim': 'Jardim', 'despensa': 'Despensa',
  'area de servico': 'Área de serviço', 'sauna': 'Sauna', 'piscina privativa': 'Piscina', 'lavabos': 'Lavabo', 'deposito privativo': 'Depósito', 'deposito': 'Depósito',
  'ar condicionado': 'Ar-condicionado', 'sistema de ar': 'Ar-condicionado', 'copa': 'Copa', 'cozinha americana': 'Cozinha americana', 'cozinha integrada': 'Cozinha americana'
};
const COND = {
  'portaria 24h': 'Portaria 24h', 'vigilancia': 'Vigilância 24h', 'salao de festas': 'Salão de festas', 'academia': 'Academia', 'fitness': 'Academia', 'playground': 'Playground',
  'brinquedoteca': 'Brinquedoteca', 'salao de jogos': 'Salão de jogos', 'quadra poliesportiva': 'Quadra poliesportiva', 'cancha de esportes': 'Quadra poliesportiva',
  'spa': 'Spa', 'sala de cinema': 'Cinema', 'cinema': 'Cinema', 'piscina': 'Piscina', 'espaco gourmet': 'Espaço gourmet', 'espaco pet': 'Pet place', 'pet place': 'Pet place',
  'coworking': 'Coworking', 'elevador': 'Elevador', 'elevadores': 'Elevador', 'bicicletario': 'Bicicletário', 'gerador': 'Gerador', 'churrasq coletiva': 'Churrasqueira coletiva',
  'churrasqueira coletiva': 'Churrasqueira coletiva', 'sauna': 'Sauna'
};
const rotulos = (lista, mapa) => [...new Set(lista.map(x => mapa[norm(x)]).filter(Boolean))];

async function pega(url, tentativas = 3) {
  for (let t = 1; t <= tentativas; t++) {
    // 08/12: sem limite, uma página que o site deixou pendurada travou o robô por 45 min
    try { const r = await fetch(url, { ...HEAD, signal: AbortSignal.timeout(30000) }); if (r.ok) return await r.text(); if (r.status === 404 || r.status === 410) return ''; } catch (e) {}
    await espera(2000 * t);
  }
  throw new Error('Habitec não respondeu: ' + url);
}

// 1) a lista: cada linha da seção "## Venda" do arquivo do bairro
// - [HT2328-HT — Apartamento, 3 quartos (1 suíte), 3 banheiros, 1 vaga, 105 m²](https://habitec.com.br/imovel/...-ht2328/128035) — Venda: R$ 720.000 — Cond. R$ 1.100/mês · IPTU R$ 150/mês — Despensa, ...
function linhas(txt) {
  txt = txt.replace(/[  ]/g, ' '); // o arquivo usa espaço "duro" depois do R$
  const bairro = ((txt.match(/^# Imóveis em (.+?), /m) || [])[1] || '').trim();
  const v = (txt.split(/\n## Venda\s*\n/)[1] || '').split(/\n## /)[0];
  return v.split('\n').filter(l => l.startsWith('- [')).map(l => {
    const m = l.match(/^- \[([^\]]*?) — ([^\]]*)\]\((https:\/\/habitec\.com\.br\/imovel\/[^)]+\/(\d+))\)(.*)$/); if (!m) return null;
    const partes = m[2].split(',').map(s => s.trim()), resto = m[5];
    const q = m[2].match(/(\d+) quartos?(?: \((\d+) suítes?\))?/) || [], s = m[2].match(/(\d+) suítes?/) || [];
    const ops = (resto.split(' — ').slice(-1)[0] || '').split(',').map(x => x.trim()).filter(x => x && !/R\$/.test(x));
    return {
      ref: m[1].trim(), tipo: partes[0], bairro, u: m[3], c: m[4], q: +q[1] || 0, s: +(q[2] || s[1]) || 0, bh: +((m[2].match(/(\d+) banheiros?/) || [])[1] || 0),
      v: +((m[2].match(/(\d+) vagas?/) || [])[1] || 0), area: m2((m[2].match(/([\d.,]+) m²/) || [])[1]),
      p: reais((resto.match(/Venda: R\$ ([\d.,]+)/) || [])[1]), cond: reais((resto.match(/Cond\. R\$ ([\d.,]+)/) || [])[1]),
      iptu: reais((resto.match(/IPTU R\$ ([\d.,]+)\/mês/) || [])[1]) * 12, ops
    };
  }).filter(Boolean);
}

// 1b) desde 03/12 (site novo da Habitec, sem os /llms/curitiba-<bairro>.txt): a lista vem do mapa do site (sitemap-imoveis-N.xml).
// O link já diz tipo, bairro e código: /imovel/apartamento-3-quartos-agua-verde-curitiba-4410080. Venda ou aluguel só a página diz.
const SLUG = /^(apartamento|cobertura|casa|sobrado|casa-de-condominio|sobrado-de-condominio)-\d+-quartos?-([a-z0-9-]+)-curitiba-(\d+)$/;
function doMapa(xml) {
  const out = [];
  for (const m of xml.matchAll(/<loc>https:\/\/habitec\.com\.br\/imovel\/([a-z0-9-]+)<\/loc>/g)) {
    const s = m[1].match(SLUG); if (!s) continue;
    const ap = /^(apartamento|cobertura)$/.test(s[1]), b = s[2].replace(/-/g, '_');
    if (ap ? !APTO_BAIRROS.includes(b) : !CASA_BAIRROS.includes(b)) continue;
    out.push({ ref: '', tipoSlug: s[1], bairroSlug: b, bairro: '', u: `${SITE}/imovel/${m[1]}`, c: s[3], q: 0, s: 0, bh: 0, v: 0, area: 0, p: 0, cond: 0, iptu: 0, ops: [] });
  }
  return out;
}

// complemento: o que vem depois da rua e número ("AP 702", "Casa 13", "Sobrado nº 19", "Bloco 3 ap 22", "273 andar3, ap303")
// (usado pela página do imóvel e, desde 08/12, pelo endereço das páginas de lista dos bairros)
function separa(rua) {
  let en = rua, cp = '', bl = '';
  const mr = rua.match(/^(.*?,\s*\d+[A-Za-z]?)\b\s*[-,/]?\s*(.+)$/);
  if (mr) {
    en = mr[1]; let x = mr[2].trim();
    const b = x.match(/\b(?:bloco|bl\.?|torre)\s*([A-Za-z]?\d+[A-Za-z]?|[A-Za-z])\b/i); if (b) { bl = b[1]; x = x.replace(b[0], ' '); }
    const ap = x.match(/\b(?:ap(?:to|t|artamento)?|unidade|un|casa|resid[êe]ncia|sobrados?|sob|sb|cobertura)\.?\s*:?\s*(?:n[º°o.]*\s*)?(\d+[A-Za-z]?)\b/i);
    const so = x.replace(/^[\s:,/-]+/, '').replace(/^n[º°o.]+\s*/i, '').match(/^(\d+[A-Za-z]?)(?![º°\d])\b/); // só o número ("702", "41A"), não "3º andar"
    const num = (en.match(/,\s*(\d+[A-Za-z]?)$/) || [])[1], v = (ap || so || [])[1] || '';
    if (v && v !== num && !/^0+$/.test(v)) cp = v;
  }
  return { en, cp, bl };
}

// 2) a página do imóvel
function ficha(html, L) {
  const lds = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map(m => { try { return JSON.parse(m[1]); } catch (e) { return null; } })
    .flatMap(o => o && o['@graph'] ? o['@graph'] : [o]);
  const ld = lds.find(o => o && o['@type'] === 'RealEstateListing'); if (!ld) return null;
  const me = ld.mainEntity || {}, ad = me.address || {};
  const t = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' | ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/(\s*\|\s*)+/g, ' | ').replace(/\s+/g, ' ');
  if (L.tipoSlug) { // site novo: o que vinha da lista agora sai da página
    const venda = [].concat(ld.offers || []).find(o => /Sell/i.test(o.businessFunction || ''));
    if (!venda) return { fora: 'aluguel' };
    L.p = Math.round(+venda.price || 0);
    const kr = t.search(/\| Ref:/), h1 = kr > 0 ? ent(t.slice(Math.max(0, kr - 300), kr).split(' | ').filter(Boolean).pop() || '') : '';
    L.ref = ((t.match(/Ref:\s*\|?\s*([A-Z]{1,5}\d+[A-Z0-9-]*)/) || [])[1] || '');
    const sob = /sobrado/i.test(h1);
    L.tipo = L.tipoSlug === 'cobertura' ? 'Cobertura' : L.tipoSlug === 'casa' ? (sob ? 'Sobrado' : 'Casa') : L.tipoSlug === 'sobrado' ? 'Sobrado'
      : L.tipoSlug === 'casa-de-condominio' ? (sob ? 'Sobrado em Condomínio' : 'Casa em Condomínio') : L.tipoSlug === 'sobrado-de-condominio' ? 'Sobrado em Condomínio'
      : /garden/i.test(h1) ? 'Apartamento Garden' : /duplex/i.test(h1) ? 'Apartamento Duplex' : /cobertura/i.test(h1) ? 'Cobertura' : 'Apartamento';
    L.area = +(me.floorSize || {}).value || 0; L.bh = +me.numberOfBathroomsTotal || 0;
  }
  // fotos: a galeria do próprio imóvel (pasta com o código dele no CDN), na ordem _1, _2…
  const pasta = new RegExp(`https://cdn\\.pipeimob\\.com\\.br/[^"'\\\\\\s]*/${L.c}/[^"'\\\\\\s]*?${L.c}_(\\d+)\\.(?:webp|jpe?g|png)`, 'g');
  const vistas = new Map(); for (const m of html.matchAll(pasta)) if (!vistas.has(+m[1])) vistas.set(+m[1], m[0]);
  let fotos = [...vistas.keys()].sort((a, b) => a - b).map(k => vistas.get(k));
  const gal = (html.match(/<script id="imovel-fotos-data" type="application\/json">([\s\S]*?)<\/script>/) || [])[1];
  if (!fotos.length) try { const g = JSON.parse(gal); if (String(g.codImovel) === L.c) fotos = g.fotos.map(f => f.src); } catch (e) {}
  // 05/12 (ele reclamou: "só foi 8 fotos, eu quero todas"): o site novo dá nome aleatório às fotos (4417033_7bbefddb-....webp, sem _1, _2)
  // e o ld+json só tem 8; a galeria inteira está nos <div class="carousel-item imovel-foto">, na ordem do anúncio
  if (!fotos.length) {
    const rx = new RegExp(`https://cdn-ms\\.pipeimob\\.com\\.br/[^"'\\\\\\s?]*/${L.c}/${L.c}_[\\w-]+\\.(?:webp|jpe?g|png)`, 'g');
    const daGaleria = [...html.matchAll(/<div class="carousel-item imovel-foto[^"]*">([\s\S]*?)<\/div>\s*<\/div>/g)].flatMap(m => m[1].match(rx) || []);
    const todas = [...new Set((daGaleria.length ? daGaleria : html.match(rx) || []))].map(u => u + '?wm=rede&codimob=1&w=1200&h=1200');
    if (todas.length) fotos = todas;
  }
  if (!fotos.length) fotos = [].concat(ld.image || []);
  const k = t.indexOf('| Características |'), f = t.indexOf('| Faça uma simulação', k);
  const car = {}, pc = (k > 0 ? t.slice(k + 19, f > 0 ? f : k + 4000) : '').split(' | ').map(s => ent(s.trim())).filter(Boolean);
  for (let i = 0; i < pc.length - 1; i++) if (/:$/.test(pc[i])) { car[pc[i].slice(0, -1)] = pc[i + 1]; i++; }
  // "Rua Alferes Ângelo Sampaio, 1013 - AP 702 | Batel - Curitiba - PR" (sem rua: só "Batel - Curitiba - PR")
  // a linha que termina em "Bairro - Cidade - PR"; a de antes é a rua (quando é rua: às vezes vem um texto no lugar)
  const seg = (t.split('| Localização |')[1] || '').split(' | ').slice(0, 4).map(s => ent(s.trim()));
  const kl = seg.findIndex(s => /^.+ - .+ - [A-Z]{2}$/.test(s));
  const lugar = kl >= 0 ? seg[kl] : '';
  let rua = kl > 0 ? seg[kl - 1].replace(/\s+,/g, ',') : '';
  if (rua.length > 90 || !(/,\s*\d/.test(rua) || /^(r\.?|rua|av\.?|avenida|al\.?|alameda|travessa|tv\.?|rod\.?|rodovia|estrada|pra[çc]a|largo|linha|via)\s/i.test(rua))) rua = '';
  let [bairro, cidade] = lugar ? lugar.split(' - ').map(s => s.trim()) : [L.bairro, 'Curitiba'];
  bairro = String(bairro || L.bairro).split('/')[0].replace(/[.\s]+$/, ''); // "Bigorrilho/Champagnat." → "Bigorrilho"
  const descricao = ent(String(me.description || ld.description || '')).replace(/\r/g, '').trim();
  const titulo = ent(ld.name || '');
  const ano = +car['Ano de construção'] || +me.yearBuilt || 0;

  let { en, cp, bl } = separa(rua);
  if (!en) en = ent(ad.streetAddress || '').replace(/\s+,/g, ',');

  // obra: o texto fala em lançamento/obra/entrega, MENOS quando diz que está pronto ou a entrega prevista já passou
  const tudo = titulo + ' ' + descricao + ' ' + rua;
  const MES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
  const ent2 = norm(tudo).match(/entrega\D{0,30}?(?:(\d{1,2}) (?:de )?|(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro) (?:de )?)?(20\d{2})/);
  const hoje = new Date(), jaEntregue = ent2 && (+ent2[3] * 12 + (+ent2[1] || MES[ent2[2]] || 12)) <= hoje.getFullYear() * 12 + hoje.getMonth() + 1;
  const pronto = /pronto para morar|im[óo]vel pronto|pronta entrega|j[áa] (?:est[áa] )?pronto/i.test(tudo) || jaEntregue;
  const cons = norm(car['Conservação']), tipo = L.tipo;
  const fora = L.p < 1000 ? 'sem preço' : /constru|planta/.test(cons) ? 'em obra' : ano > hoje.getFullYear() ? 'em obra'
    : /na planta/i.test(tudo) || (OBRA.test(tudo) && !pronto) ? 'lançamento' : '';
  if (fora) return { fora };

  // o site novo (03/12) não mostra mais o nome do condomínio: fica o da atualização anterior (L.eAnt)
  const condNome = (/^(sim|n[ãa]o|-)$/i.test(String(car['Condomínio'] || '').trim()) ? '' : ent(car['Condomínio'] || '').trim()) || L.eAnt || '';
  const condFee = reais(car['Valor condomínio']) || L.cond;
  const casa = CASA.test(tipo);
  let t2;
  if (casa) {
    const emCond = /condom/i.test(tipo) || !!condNome || /^sim$/i.test(String(car['Condomínio'] || '').trim()) || condFee >= 100 || /\bem condom[ií]nio\b|condom[ií]nio fechado/i.test(titulo + ' ' + descricao);
    const sob = /^Sobrado/.test(tipo) || /sobrado|\bsob\b|\bsb\b/i.test(rua);
    t2 = (sob ? 'Sobrado' : 'Casa') + (emCond ? ' em condomínio' : ''); // 29/11 (2º pedido): casa de rua também entra
  } else t2 = /Cobertura/.test(tipo) ? 'Cobertura' : /Garden/.test(tipo) ? 'Apartamento garden' : 'Apartamento';

  const total = m2(car['Área total']), terr = m2(car['Área do terreno']);
  let priv = m2(car['Área privativa']) || L.area || +(me.floorSize || {}).value || 0;
  if (priv < 10) priv = total || 0; // "1 m²": a ficha errou a privativa
  // studio/kitnet que a Habitec cadastrou como apartamento: fora ("tudo apartamentos"), como os que ela já chama de Kitnet/Studio
  if (!casa && (priv < 25 || /\b(st[uú]dio|kitnet|kitinete|loft)\b/i.test(titulo + ' ' + descricao.slice(0, 200)))) return { fora: 'studio' };
  const sim = k => car[k] && !/^n[ãa]o$/i.test(car[k]);
  const ops = L.ops.concat(Object.keys(car).filter(sim));
  const mob = sim('Mobiliado') || L.ops.includes('Mobiliado'), semi = L.ops.includes('Semimobiliado');
  const itens = rotulos(ops, ITENS), condItens = rotulos(ops, COND);
  if (casa && (L.ops.includes('Piscina') || sim('Piscina')) && !condNome && !/condom/i.test(tipo)) itens.push('Piscina');
  const i = {
    c: L.c, t: t2, cat: tipo, ti: titulo, b: bairro || '', ci: cidade || 'Curitiba',
    q: Math.max(L.q || +car['Quartos'] || +me.numberOfBedrooms || 0, L.s || +car['Suítes'] || 0), s: L.s || +car['Suítes'] || 0, v: L.v || +car['Vagas de garagem'] || 0,
    a: Math.round(priv), at: casa ? Math.round(terr) : 0, aq: Math.round(priv),
    mo: mob ? 's' : semi ? 'm' : 'n', ob: 'r', p: L.p, f: fotos[0] || '', e: condNome, en, cp, bl, ref: L.ref.replace(/-[A-Z]+$/, ''), u: L.u, du: ''
  };
  const detalhe = Object.assign({}, i, {
    cond: Math.round(condFee), iptu: Math.round(reais(car['IPTU']) || L.iptu), bh: L.bh || +car['Banheiros'] || 0,
    ap: casa ? 0 : Math.round(priv), ac: casa ? Math.round(priv) : 0, atot: casa ? 0 : Math.round(total), apa: 0, mob, ano,
    andar: +car['Andar'] || 0, itens, condItens, descricao, fotos
  });
  return { i, detalhe, fora: '' };
}

// lista dos bairros escolhidos (o mesmo imóvel só uma vez)
const lista = new Map(), porBairro = {};
const indice = await pega(`${SITE}/sitemap.xml`);
const mapas = [...indice.matchAll(/<loc>(https:\/\/habitec\.com\.br\/sitemap-imoveis-\d+\.xml)<\/loc>/g)].map(m => m[1]);
if (!mapas.length) throw new Error('Mapa do site da Habitec sem a lista de imóveis');
for (const u of mapas) { for (const l of doMapa(await pega(u))) { lista.set(l.c, l); porBairro[l.bairroSlug] = (porBairro[l.bairroSlug] || 0) + 1; } await espera(500); }
if (lista.size < 150) throw new Error('Lista de imóveis estranha: ' + lista.size);

// 08/12: a página do imóvel do site novo não traz número nem complemento, mas as páginas de lista por bairro
// (/venda/todos/curitiba/<bairro>?pagina=N) trazem o "endereco" de cada anúncio como a Habitec cadastrou: "Rua Mato Grosso, 80 - Ap 403 B".
// (Em 08/12 só ~3% vinham com complemento, e todos já estavam guardados; serve para os que entrarem.) robots.txt: Allow / menos /api/.
const DA_LISTA = new Map(); let pagsLista = 0;
for (const b of [...new Set(APTO_BAIRROS.concat(CASA_BAIRROS))].map(b => b.replace(/_/g, '-'))) {
  for (let pg = 1; pg <= 80; pg++) {
    let h = ''; try { h = (await pega(`${SITE}/venda/todos/curitiba/${b}` + (pg > 1 ? `?pagina=${pg}` : ''))).replace(/\\"/g, '"'); } catch (e) { break; }
    pagsLista++; let novos = 0;
    for (const m of h.matchAll(/"codigo":"(\d+)","slug":"[^"]*","titulo":"[^"]*","endereco":"([^"]*)","condominioNome":(?:"([^"]*)"|null),"finalidade":"venda"/g)) {
      if (!DA_LISTA.has(m[1])) novos++;
      DA_LISTA.set(m[1], { end: ent(m[2]).replace(/\s+,/g, ',').trim(), e: ent(m[3] || '').trim() });
    }
    if (!novos || !new RegExp(`pagina=${pg + 1}\\b`).test(h)) break;
    await espera(400);
  }
}

await mkdir(DIR, { recursive: true });
let anterior = 0; const ANT = new Map();
try { const a = JSON.parse(await readFile(OUT, 'utf8')); anterior = a.noSite || a.total || 0; a.imoveis.forEach(i => ANT.set(i.c, i)); } catch {}
const imoveis = [], fora = {}, doCofre = cofre('habitec'); let falhas = 0, guardados = 0, daLista = 0, lidos = 0; // lidos no site: mede se a importação veio inteira
// o site novo mostra só a rua (sem número nem complemento): fica o da atualização anterior, se é o mesmo código na mesma rua
function guardaEndereco(r, L) {
  const a = ANT.get(L.c); if (!a || r.i.cp || /,\s*\d/.test(r.i.en)) return;
  if (!a.en || (r.i.en && !norm(a.en).startsWith(norm(r.i.en)))) return;
  for (const k of ['en', 'cp', 'bl']) { r.i[k] = a[k] || ''; r.detalhe[k] = a[k] || ''; }
  guardados++;
}
const fila = [...lista.values()];
async function trabalhador() {
  while (fila.length) {
    const L = fila.shift();
    L.eAnt = (ANT.get(L.c) || {}).e || '';
    try {
      let r = null;
      for (let t = 1; t <= 3 && !r; t++) { const html = await pega(L.u); if (!html) break; r = ficha(html, L); if (!r) await espera(2500 * t); }
      if (!r) { fora['sem dados'] = (fora['sem dados'] || 0) + 1; continue; }
      if (r.fora) { fora[r.fora] = (fora[r.fora] || 0) + 1; continue; }
      if (L.tipoSlug && !(APTO.test(L.tipo) || CASA.test(L.tipo))) { fora['tipo'] = (fora['tipo'] || 0) + 1; continue; }
      guardaEndereco(r, L);
      // endereço da lista do bairro: vale quando traz o que a página não trouxe (número e/ou complemento)
      const dl = DA_LISTA.get(L.c);
      if (dl && dl.end) {
        const x = separa(dl.end);
        if ((x.cp && !r.i.cp) || (/,\s*\d/.test(x.en) && !/,\s*\d/.test(r.i.en))) { for (const k of ['en', 'cp', 'bl']) if (x[k]) { r.i[k] = x[k]; r.detalhe[k] = x[k]; } daLista++; }
        if (dl.e && !r.i.e) { r.i.e = dl.e; r.detalhe.e = dl.e; }
      }
      lidos++;
      // 08/12 (pedido dele): só os anúncios COM complemento (o do site, o da lista, o da atualização anterior ou o do cofre) — ver so-complemento.mjs
      const cp = String(r.i.cp || '').trim() || doCofre(L.c).cp;
      if (!temComplemento(cp)) { fora['sem complemento'] = (fora['sem complemento'] || 0) + 1; continue; }
      r.i.cp = r.detalhe.cp = cp;
      // casa/sobrado que já estava: fica o tipo de antes (o site novo não diz mais se é de condomínio, e o título às vezes chama sobrado de casa)
      const tAnt = (ANT.get(L.c) || {}).t || '';
      if (/^(Casa|Sobrado)/.test(tAnt) && /^(Casa|Sobrado)/.test(r.i.t)) { r.i.t = tAnt; r.detalhe.t = tAnt; }
      await writeFile(new URL(L.c + '.json', DIR), JSON.stringify(r.detalhe));
      imoveis.push(r.i);
    } catch (e) { falhas++; }
    await espera(400);
  }
}
await Promise.all([trabalhador(), trabalhador()]);
if (lidos < Math.max(100, anterior * 0.7)) throw new Error(`Importação incompleta: ${lidos} lidos no site (antes ${anterior}), falhas ${falhas}`);
const ativos = new Set(imoveis.map(i => i.c));
for (const f of await readdir(DIR)) if (f.endsWith('.json') && !ativos.has(f.replace('.json', ''))) await unlink(new URL(f, DIR));
imoveis.sort((a, b) => b.p - a.p);
await writeFile(OUT, JSON.stringify({ fonte: 'Habitec Imóveis (habitec.com.br): apartamentos prontos em 8 bairros e casas e sobrados na região do Campo Comprido, Santa Quitéria e Portão, Santo Inácio e Vista Alegre', atualizadoEm: new Date().toISOString(), total: imoveis.length, noSite: lidos, imoveis }));
const porTipo = {}; imoveis.forEach(i => { porTipo[i.t] = (porTipo[i.t] || 0) + 1; });
console.log(`Estoque da Habitec: ${imoveis.length} imóveis (${lista.size} na seleção, ${falhas} falhas, endereço guardado da anterior em ${guardados}, da lista do bairro em ${daLista}; ${pagsLista} páginas de lista). Fora:`, fora);
console.log('Por tipo:', porTipo, '| por bairro (lista):', porBairro);
console.log('com número', imoveis.filter(i => /,\s*\d/.test(i.en)).length, '| com complemento', imoveis.filter(i => i.cp).length, '| com condomínio', imoveis.filter(i => i.e).length, '| sem foto', imoveis.filter(i => !i.f).length, '| sem área', imoveis.filter(i => !i.aq).length);
