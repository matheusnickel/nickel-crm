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
// tem o número da unidade? (tira "7 andar", "8º andar" antes de procurar o número)
export const temComplemento = cp => /\d/.test(String(cp || '').replace(/\d+\s*[ºo°ª]?\s*andar/gi, ''));
