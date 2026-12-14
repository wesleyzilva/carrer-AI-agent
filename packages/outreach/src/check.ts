import { guardGeneratedText } from "@career/llm";
import { BLOCKS, type Block } from "./blocks.js";

export interface CheckOptions {
  maxChars: number;
  blocks?: readonly Block[] | undefined;
  /** Conferência extra injetada pelo chamador, por exemplo `outgoingProblems` com a política privada do .env. */
  extra?: ((text: string) => string[]) | undefined;
}

/** Número de equipe ("30+ engineers", "4 squads"): só vale quando o bloco de liderança estiver confirmado. */
const TEAM_FIGURE = /\b\d{1,3}\+?\s*(engineers?|engenheir[oa]s?|squads?|people|pessoas|developers|desenvolvedores)\b/i;

/**
 * Confere o texto antes de ir para o LinkedIn. Devolve a lista de problemas (vazia = ok):
 * artefatos de markdown, placeholders, headline fora do padrão, número de equipe não confirmado,
 * tamanho, e o guard anti-alucinação do perfil. O envio continua sendo seu.
 */
export function checkOutgoing(text: string, opts: CheckOptions): string[] {
  const blocks = opts.blocks ?? BLOCKS;
  const issues: string[] = [];

  if (/\*\*|&amp;|&#\d+;|^#{1,6}\s/m.test(text)) issues.push("markdown_artifact: sobrou ** , &amp; ou # no texto");
  if (/\{[a-z]+\}|\[(name|nome)\]/i.test(text)) issues.push("placeholder: há {campo} sem preencher");
  if (/agentic technical project manager/i.test(text)) {
    issues.push('headline: use "Agentic TPM" (ou "Agentic Technical Program Manager"), o mesmo do site, dos CVs e do LinkedIn');
  }
  const leadershipPending = blocks.some((b) => b.id === "lideranca" && b.status === "pending");
  if (leadershipPending && TEAM_FIGURE.test(text)) {
    issues.push("team_figure_unconfirmed: número de equipe/squads ainda diverge entre LinkedIn e vídeo; confirme antes de citar");
  }
  if (text.length > opts.maxChars) issues.push(`too_long: ${text.length} caracteres (limite ${opts.maxChars})`);

  for (const g of guardGeneratedText(text).issues) issues.push(`guard: ${g}`);
  for (const e of opts.extra?.(text) ?? []) issues.push(`policy: ${e}`);
  return issues;
}
