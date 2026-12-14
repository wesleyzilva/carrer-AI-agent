import type { TouchKind } from "@career/core";

/** Portfolio público (não é segredo). Pode ser trocado por PORTFOLIO_URL no .env. */
export const PORTFOLIO_URL = "https://wesleyzilva.github.io/portfolio/";

export interface OutreachLimits {
  /** Dias mínimos entre dois envios meus sem resposta no meio. */
  followupGapDays: number;
  /** Follow-ups sem resposta antes de o recrutador ser considerado "cold". */
  maxFollowupsWithoutReply: number;
  /** Teto de caracteres por tipo de toque. */
  maxChars: Record<TouchKind, number>;
  /** Blocos opcionais por toque: cada follow-up traz pouco e novo, não tudo de novo. */
  maxOptionalBlocks: Record<TouchKind, number>;
}

export const DEFAULT_LIMITS: OutreachLimits = {
  followupGapDays: 7,
  maxFollowupsWithoutReply: 2,
  // Nota de convite do LinkedIn: 200 caracteres na conta gratuita (300 no Premium).
  maxChars: { invite_note: 200, first_message: 900, followup: 700 },
  maxOptionalBlocks: { invite_note: 0, first_message: 2, followup: 2 },
};

const int = (v: string | undefined): number | null => {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
};

/** Limites padrão, ajustáveis pelo .env (OUTREACH_*), sem valores sensíveis. */
export function limitsFromEnv(env: Record<string, string | undefined>): OutreachLimits {
  return {
    followupGapDays: int(env["OUTREACH_FOLLOWUP_GAP_DAYS"]) ?? DEFAULT_LIMITS.followupGapDays,
    maxFollowupsWithoutReply: int(env["OUTREACH_MAX_FOLLOWUPS"]) ?? DEFAULT_LIMITS.maxFollowupsWithoutReply,
    maxChars: {
      invite_note: int(env["LINKEDIN_NOTE_MAX"]) ?? DEFAULT_LIMITS.maxChars.invite_note,
      first_message: int(env["OUTREACH_FIRST_MAX_CHARS"]) ?? DEFAULT_LIMITS.maxChars.first_message,
      followup: int(env["OUTREACH_FOLLOWUP_MAX_CHARS"]) ?? DEFAULT_LIMITS.maxChars.followup,
    },
    maxOptionalBlocks: { ...DEFAULT_LIMITS.maxOptionalBlocks },
  };
}

/**
 * Link do portfolio com UTM por recrutador. `slug` é opaco (r-xxxxxx): o GA4 mostra qual
 * conversa gerou a visita ou o uso do #askToTPM sem expor o nome de ninguém.
 */
export function portfolioLink(slug: string, base: string = PORTFOLIO_URL): string {
  const root = base.endsWith("/") ? base : `${base}/`;
  const q = new URLSearchParams({ utm_source: "linkedin", utm_medium: "dm", utm_campaign: "recruiter", utm_content: slug });
  return `${root}?${q.toString()}#askToTPM`;
}
