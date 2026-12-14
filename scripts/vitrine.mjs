// Site de imóveis para o cliente (13/12, pedido do Matheus): "um link para mandar quando o cliente pergunta se eu tenho site".
// A marca é a Nickel e tudo aparece como da Nickel (pedido dele); a logo das imobiliárias fica só onde já está, nas fotos.
// Este script monta os dados do site em imoveis/:
//   imoveis/dados.json  = a lista (sem endereço, complemento, código ou link da imobiliária)
//   imoveis/n/<id>.json = a ficha de cada imóvel Nickel (do Firebase), e as fotos dele em imoveis/f/<foto>-g.webp e -m.webp
//   imoveis/capa.jpg    = a foto da prévia do link no WhatsApp
// O <id> de cada imóvel é o mesmo hash das prévias (previaId): a Carteira acha o imóvel colando o link do site na busca.
// Ficam fora: locação, comercial, sem preço, sem foto, os repetidos (fica o 1º do grupo, como na Carteira) e os anúncios
// das imobiliárias que viraram Nickel (campo "igual").
// Roda depois de cada atualização dos estoques (logo depois do previas.mjs). À mão: node scripts/vitrine.mjs
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import sharp from 'sharp';
// o mesmo hash das prévias e da Carteira (cyrb53); copiado, porque importar o previas.mjs rodaria ele inteiro
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
const previaId = k => cyrb53('nickel:' + k).toString(36);

const RAIZ = new URL('../', import.meta.url), OUT = new URL('../imoveis/', import.meta.url);
const ARQ = { j8: 'j8', gon: 'goncalves', sis3: 'sis3', zireh: 'zireh', arya: 'arya', prates: 'prates', pilar: 'pilar', entre: 'entre', v6: 'v6', corretare: 'corretare', mybroker: 'mybroker', nn: 'nn', habitec: 'habitec', uniko: 'uniko', baumhaus: 'baumhaus', connectare: 'connectare', apolar: 'apolar' };
const TIPOS = ['Casa', 'Casa em condomínio', 'Sobrado', 'Sobrado em condomínio', 'Apartamento', 'Apartamento garden', 'Cobertura', 'Terreno', 'Terreno em condomínio'];
const J8_TIPO = { 'APARTAMENTO': 'Apartamento', 'APARTAMENTO GARDEN': 'Apartamento garden', 'COBERTURA': 'Cobertura', 'CASA': 'Casa', 'CASA CONDOMINIO FECHADO': 'Casa em condomínio',
  'SOBRADO': 'Sobrado', 'SOBRADO CONDOMINIO FECHADO': 'Sobrado em condomínio', 'TERRENO': 'Terreno', 'TERRENO CONDOMINIO FECHADO': 'Terreno em condomínio' };
const GRUPO = t => /^(Casa|Sobrado)/.test(t) ? 'Casa' : /^Apartamento/.test(t) ? 'Apartamento' : t === 'Cobertura' ? 'Cobertura' : /^Terreno/.test(t) ? 'Terreno' : 'Comercial';
const semAc = x => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const empDe = e => e ? (/[a-zà-ú]/.test(e) ? e : e.toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase())) : '';
const existe = u => access(u).then(() => true, () => false);

await mkdir(new URL('n/', OUT), { recursive: true });
await mkdir(new URL('f/', OUT), { recursive: true });

// ── Nickel (Firebase) ──
const FB = 'https://firestore.googleapis.com/v1/projects/nickel-crm/databases/(default)/documents', KEY = 'AIzaSyAV1IBBj0usYroywP0i-SLFSHVJh8_S2-g';
const val = f => f == null ? null : 'stringValue' in f ? f.stringValue : 'integerValue' in f ? +f.integerValue : 'doubleValue' in f ? f.doubleValue
  : 'booleanValue' in f ? f.booleanValue : 'arrayValue' in f ? (f.arrayValue.values || []).map(val) : null;
const nickel = [], escondeIgual = new Set();
let fotosNovas = 0;
async function fotoNickel(fid) {
  const g = new URL(`f/${fid}-g.webp`, OUT), m = new URL(`f/${fid}-m.webp`, OUT);
  if (await existe(g) && await existe(m)) return true; // a foto de um id nunca muda: baixa uma vez só
  const r = await fetch(`${FB}/nickel_fotos/${fid}?key=${KEY}&mask.fieldPaths=g`);
  const s = r.ok ? (((await r.json()).fields || {}).g || {}).stringValue : '';
  if (!s || !s.startsWith('data:image/')) return false;
  const bruto = Buffer.from(s.slice(s.indexOf(',') + 1), 'base64');
  await writeFile(g, await sharp(bruto).rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 74 }).toBuffer());
  await writeFile(m, await sharp(bruto).rotate().resize(720, 720, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 70 }).toBuffer());
  fotosNovas++; return true;
}
let nickelOk = true;
try {
  const r = await fetch(`${FB}/nickel_imoveis?key=${KEY}&pageSize=300`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  for (const d of (await r.json()).documents || []) {
    const o = Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, val(v)])), id = d.name.split('/').pop();
    [].concat(o.igual || []).forEach(k => escondeIgual.add(k)); // o anúncio da imobiliária que é o mesmo imóvel não aparece de novo
    if (o.status !== 'ativo' || !TIPOS.includes(o.t) || !o.p) continue;
    const fotos = [];
    for (const fid of o.fotos || []) if (/^[\w-]+$/.test(fid) && await fotoNickel(fid)) fotos.push(fid);
    if (!fotos.length) continue;
    const g = GRUPO(o.t), aq = g === 'Terreno' ? o.at : g === 'Casa' ? (o.ac || o.ap) : o.ap;
    const ficha = { t: o.t, b: o.b, ci: o.ci || 'Curitiba', e: o.e || '', q: o.q || 0, s: o.s || 0, v: o.v || 0, bh: o.bh || 0, ap: o.ap || 0, ac: o.ac || 0, at: o.at || 0, atot: o.atot || 0,
      p: o.p, cond: o.cond || 0, mo: o.mo || '', ano: o.ano || 0, itens: o.itens || [], condItens: o.condItens || [], descricao: o.descricao || '', fotos };
    const hid = previaId('nickel:' + id);
    await writeFile(new URL(`n/${hid}.json`, OUT), JSON.stringify(ficha));
    nickel.push({ id: hid, n: 1, d: 'n/' + hid, t: o.t, b: o.b, ci: ficha.ci, e: ficha.e, p: o.p, aq: aq || 0, at: g === 'Casa' ? o.at || 0 : 0, q: ficha.q, s: ficha.s, v: ficha.v, mo: ficha.mo, f: 'f/' + fotos[0] + '-m.webp', du: o.atualizadoEm || '' });
  }
} catch (e) { nickelOk = false; console.log('Site: não consegui ler os imóveis Nickel do Firebase (' + e.message + ').'); }
if (!nickelOk) { // sem a nuvem, mantém os Nickel da última vez
  try { nickel.push(...JSON.parse(await readFile(new URL('dados.json', OUT), 'utf8')).imoveis.filter(i => i.n)); } catch (e) {}
}

// ── imobiliárias ──
const rep = JSON.parse(await readFile(new URL('dados/repetidos.json', RAIZ), 'utf8'));
const escondeRep = new Set(rep.grupos.flatMap(g => g.slice(1)));
const GRAFIA = new Map(), cont = {};
const todos = [];
for (const [src, arq] of Object.entries(ARQ)) {
  let j; try { j = JSON.parse(await readFile(new URL(`dados/${arq}.json`, RAIZ), 'utf8')); } catch (e) { continue; }
  for (const i of j.imoveis) {
    if (i.b) { const o = cont[semAc(i.b)] ||= {}; o[i.b.trim()] = (o[i.b.trim()] || 0) + 1; }
    const k = src + ':' + i.c, t = src === 'j8' ? J8_TIPO[i.t] || '' : TIPOS.includes(i.t) ? i.t : '';
    if (!t || !(i.p > 0) || !i.f || !i.b || escondeRep.has(k) || escondeIgual.has(k)) continue;
    const g = GRUPO(t);
    todos.push({ id: previaId(k), d: arq + '/' + i.c, t, b: i.b, ci: i.ci || 'Curitiba', e: empDe(i.e), p: i.p, aq: i.aq || 0, at: g === 'Casa' ? i.at || 0 : 0, q: i.q || 0, s: i.s || 0, v: i.v || 0, mo: i.mo || '', f: i.f, du: i.du || '' });
  }
}
// a escrita mais usada de cada bairro ("BIGORRILHO" -> "Bigorrilho"), como nas prévias
for (const [k, o] of Object.entries(cont)) {
  const l = Object.keys(o), bom = l.filter(x => x !== x.toUpperCase() && x !== x.toLowerCase());
  const p = bom.length ? bom : l.map(x => x.toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()));
  GRAFIA.set(k, p.sort((x, y) => /[À-ú]/.test(y) - /[À-ú]/.test(x) || (o[y] || 0) - (o[x] || 0))[0]);
}
const bairro = b => semAc(b) === 'cic' ? 'CIC' : GRAFIA.get(semAc(b)) || String(b || '').trim();
const lista = nickel.concat(todos).map(i => ({ ...i, b: bairro(i.b) }));
// dados.json: chaves curtas, campos vazios fora (fica menor para abrir rápido no celular)
const enxuto = lista.map(i => Object.fromEntries(Object.entries(i).filter(([, v]) => v !== '' && v !== 0)));
await writeFile(new URL('dados.json', OUT), JSON.stringify({ geradoEm: new Date().toISOString(), total: enxuto.length, imoveis: enxuto }));

// a foto da prévia do link do site no WhatsApp: a capa do imóvel Nickel mais caro, em 1200×630
const topo = nickel.slice().sort((a, b) => b.p - a.p)[0];
if (topo) {
  const g = await readFile(new URL(topo.f.replace('-m.webp', '-g.webp'), OUT));
  await writeFile(new URL('capa.jpg', OUT), await sharp(g).resize(1200, 630, { fit: 'cover', position: 'attention' }).jpeg({ quality: 74, mozjpeg: true }).toBuffer());
  await writeFile(new URL('topo.webp', OUT), await sharp(g).webp({ quality: 76 }).toBuffer()); // a foto grande do topo do site
}
console.log(`Site: ${lista.length} imóveis (${nickel.length} Nickel, ${todos.length} das imobiliárias); ${fotosNovas} fotos Nickel novas.`);
