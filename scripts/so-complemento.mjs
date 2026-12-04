// 04/12, pedido do Matheus: da CORRETARE e da CONNECTARE só entram os anúncios COM complemento — na base que já existe e nos
// novos, em toda atualização ("se não aparece complemento, eu não quero; se aparece, eu quero").
// Complemento = o do site ou, se veio vazio, o do cofre (dados/complementos.json). Só vale com o NÚMERO da unidade: "ap 803",
// "Casa 22", "24B", "Sobrado, 01". Texto sem número ("apto", "Casa", "GARDEN", "Torre A") ou só o andar ("2 andar") não serve.
import { readFileSync } from 'node:fs';

export function cofre(src) {
  let c = {};
  try { c = JSON.parse(readFileSync(new URL('../dados/complementos.json', import.meta.url), 'utf8')).c || {}; } catch (e) {}
  return codigo => { const x = c[src + ':' + codigo] || {}; return { cp: String(x.cp || '').trim(), bl: String(x.bl || '').trim() }; };
}
// tem o número da unidade? Antes de procurar o número tira o que não é a unidade: andar ("7 andar", "9 pavimento"), torre/bloco
// ("Torre 3", "Bl. 14"), vaga ("vaga 17") e número antigo da casa ("(Antigo 321)"). "Sobrado III" (romano) vale.
export const temComplemento = cp => {
  // endereço escrito no lugar do complemento ("Alameda X 512", "esquina com R. Y, 388", "End. certo: ...") não é unidade
  if (/^\s*(rua|r\.|alameda|al\.|av\.?|avenida|travessa|tv\.?|esquina|end\.?|endere)/i.test(String(cp || ''))) return false;
  const s = String(cp || '').replace(/\bZ[A-Z]{1,3}\s*-?\s*\d+/g, '').replace(/\d+\s*[ºo°ª]?\s*(andar|pavimento)/gi, '').replace(/\b(torre|bloco|bl|vaga|antigo)\b\.?\s*[-:nº°]*\s*\w+/gi, '');
  return /\d/.test(s) || /\b(casa|sobrado|sobr|sb|resid[eê]ncia|unidade|apto?|apartamento)\b\.?\s*[-:nº°]*\s*[IVX]{1,4}\b/i.test(s);
};
