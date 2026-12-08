// 08/12: também APOLAR, HABITEC, ÚNIKO, BAUM HAUS, MY BROKER e NN ASSESSORIA (pedido dele: "essas imobiliárias eu só quero os anúncios com complemento").
// 04/12, pedido do Matheus: da CORRETARE e da CONNECTARE só entram os anúncios COM complemento — na base que já existe e nos
// novos, em toda atualização ("se não aparece complemento, eu não quero; se aparece, eu quero").
// Complemento = o do site ou, se veio vazio, o do cofre (dados/complementos.json). Só vale com o NÚMERO da unidade: "ap 803",
// "Casa 22", "24B", "Sobrado, 01". Texto sem número ("apto", "Casa", "GARDEN", "Torre A") ou só o andar ("2 andar") não serve.
import { readFileSync, readdirSync } from 'node:fs';

export function cofre(src) {
  let c = {};
  try { c = JSON.parse(readFileSync(new URL('../dados/complementos.json', import.meta.url), 'utf8')).c || {}; } catch (e) {}
  return codigo => { const x = c[src + ':' + codigo] || {}; return { cp: String(x.cp || '').trim(), bl: String(x.bl || '').trim() }; };
}
// 08/12: na My Broker o "complemento" às vezes é o NÚMERO DO PRÉDIO na rua (Mirage Silva Jardim "2733", Claudio Cunha "896"), porque o
// site não mostra o número. Confere nas outras imobiliárias: se alguma tem "<mesma rua>, <esse número>", é o número da rua, não a unidade.
const ruaNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^\s*(rua|r\.?|avenida|av\.?|alameda|al\.?|travessa|tv\.?)\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();
let NUMS = null;
export function ehNumeroDaRua(rua, cp) {
  const n = (String(cp || '').trim().match(/^(?:n[º°o.]*\s*)?(\d{1,5})$/) || [])[1]; if (!n || !rua) return false;
  if (!NUMS) {
    NUMS = new Set();
    const dir = new URL('../dados/', import.meta.url);
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json') || /^(repetidos|entradas|complementos|opcionais)/.test(f)) continue;
      try { for (const i of JSON.parse(readFileSync(new URL(f, dir), 'utf8')).imoveis || []) { const m = String(i.en || '').match(/^(.+?),\s*(\d{1,5})\b/); if (m) NUMS.add(ruaNorm(m[1]) + '|' + m[2]); } } catch (e) {}
    }
  }
  return NUMS.has(ruaNorm(String(rua).split(',')[0]) + '|' + n);
}
// tem o número da unidade? Antes de procurar o número tira o que não é a unidade: andar ("7 andar", "9 pavimento"), torre/bloco
// ("Torre 3", "Bl. 14"), vaga ("vaga 17") e número antigo da casa ("(Antigo 321)"). "Sobrado III" (romano) vale.
export const temComplemento = cp => {
  // endereço escrito no lugar do complemento ("Alameda X 512", "esquina com R. Y, 388", "End. certo: ...") não é unidade
  if (/^\s*(rua|r\.|alameda|al\.|av\.?|avenida|travessa|tv\.?|esquina|end\.?|endere)/i.test(String(cp || ''))) return false;
  // 08/12: texto que não é unidade e tem número ("Apartamento em construção - Entrega 2029", "10 unidades disponiveis", "Ano 2020")
  const s = String(cp || '').replace(/\b(entrega|previs[aã]o|constru[çc][aã]o|ano|pronto)\b[^\d]{0,20}(19|20)\d\d\b/gi, '').replace(/\b\d+\s+unidades\b/gi, '')
    .replace(/\bZ[A-Z]{1,3}\s*-?\s*\d+/g, '').replace(/\d+\s*[ºo°ª]?\s*(andar|pavimento)/gi, '').replace(/\b(torre|bloco|bl|vaga|antigo)\b\.?\s*[-:nº°]*\s*\w+/gi, '');
  return /\d/.test(s) || /\b(casa|sobrado|sobr|sb|resid[eê]ncia|unidade|apto?|apartamento)\b\.?\s*[-:nº°]*\s*[IVX]{1,4}\b/i.test(s);
};
