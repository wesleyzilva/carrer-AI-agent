import { normalizeText, type BlockRef } from "@career/core";
import { BLOCKS, type Block } from "./blocks.js";

/**
 * Descobre quais blocos um texto já enviado contém, pelos trechos-assinatura de cada bloco.
 * Serve para o histórico importado do LinkedIn e para registrar uma mensagem editada à mão.
 * Blocos de moldura (saudação, fecho, assinatura) não têm assinatura e nunca aparecem aqui.
 */
export function detectBlocks(text: string, blocks: readonly Block[] = BLOCKS): BlockRef[] {
  const folded = normalizeText(text);
  const found: BlockRef[] = [];
  for (const b of blocks) {
    if (b.fingerprints.some((fp) => folded.includes(normalizeText(fp)))) found.push({ id: b.id, version: b.version });
  }
  return found;
}
