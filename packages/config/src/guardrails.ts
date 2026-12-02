/**
 * Guardrails: o que o agente nunca faz em nome do candidato. Detalhes em docs/GUARDRAILS.md.
 *
 * Regras públicas ficam aqui. Valores privados (pisos de salário, pretensão, câmbio, empresas
 * bloqueadas, termos internos do empregador, respostas de autorização de trabalho) vêm só do
 * `.env` (`GUARD_*`), nunca do repositório, e nunca vão para log, banco de vagas ou resumo.
 * Sem os pisos no `.env`, nada é liberado para candidatura (falha fechada).
 */
import type { SiteId } from "./sources.js";

export type GuardStatus = "ok" | "review" | "block";
export type Engagement = "contractor" | "employee" | "unknown";

export const GUARD_REASONS_PT = {
  no_private_policy: "sem pisos no .env: só leitura, nenhuma candidatura",
  pay_below_floor: "salário abaixo do seu mínimo",
  pay_range_crosses_floor: "faixa cruza o seu mínimo: negociar no topo",
  pay_unconverted: "salário em moeda sem câmbio",
  pay_period_guessed: "período do salário deduzido: confirmar",
  employee_floor_missing: "emprego sem mínimo definido: confirmar",
  location_restricted: "não aceita quem trabalha do Brasil",
  location_mixed: "local misto: confirmar se aceita Brasil",
  location_unclear: "remoto sem país: confirmar se aceita Brasil",
  location_needs_review: "presencial, híbrido ou patrocínio: confirmar",
  requirement_blocked: "exige clearance ou mudança de país",
  scam_signal: "sinal de golpe",
  blocked_company: "empresa bloqueada",
  off_target_role: "cargo fora do alvo",
  already_applied: "já candidatado",
  company_cap: "limite de candidaturas na empresa",
  daily_cap: "limite diário atingido: fica para amanhã",
} as const;
export type GuardReason = keyof typeof GUARD_REASONS_PT;

/** Ações que ficam com a pessoa, em qualquer modo. O fluxo de candidatura mostra esta lista. */
export const HUMAN_ONLY_ACTIONS = [
  "clicar em Enviar numa candidatura (exceto AUTO liberado por site e por vaga)",
  "fazer teste, avaliação, quiz ou entrevista gravada",
  "criar conta, definir senha ou aceitar termos, política de privacidade ou arbitragem",
  "resolver captcha ou desafio de login",
  "assinar ou marcar declarações (I certify, I agree, background check, non-compete)",
  "mandar convite ou mensagem no LinkedIn",
  "anexar qualquer coisa além do CV recomendado (nada de documento, diploma ou holerite)",
] as const;

/** Sites cujos termos proíbem automação: nunca AUTO, mesmo que sources.ts diga o contrário. */
export const NEVER_AUTO_SITES: readonly SiteId[] = ["linkedin", "indeed", "glassdoor"];

/** Horas para converter salário em USD/hora (40 h × 52 semanas; mês = ano / 12). */
export const GUARD_HOURS = { perYear: 2080, perMonth: 2080 / 12, perDay: 8 } as const;

/** O limite diário total é GLOBAL_LIMITS.maxPerDay (sources.ts). */
export const GUARD_CAPS = { perCompany30Days: 2, reapplyAfterDays: 90 } as const;

const re = (patterns: string[]) => patterns.map((pattern) => new RegExp(pattern));

/** Padrões sobre texto normalizado (minúsculo, sem acento). */
export const GUARD_PATTERNS = {
  locationRestricted: re([
    String.raw`\b(us|u\.s\.|usa|united states)[ -]only\b`,
    String.raw`\bonly (in|from) (the )?(us|u\.s\.|usa|united states)\b`,
    String.raw`\bmust (be )?(located|based|residing|reside|live|living) in (the )?(us|u\.s\.|usa|united states|canada|uk|united kingdom|europe|eu|india|australia)\b`,
    String.raw`\b(us|u\.s\.) (citizens?|persons?|residents?) only\b`,
    String.raw`\b(authori[sz]ed|eligible|legally able) to work in the (us|u\.s\.|usa|united states|uk|united kingdom|eu|european union|canada)\b`,
    String.raw`\b(eu|europe|uk|emea|apac)[ -]only\b`,
  ]),
  locationOpen: re([
    String.raw`\bworldwide\b`,
    String.raw`\banywhere\b`,
    String.raw`\bany country\b`,
    String.raw`\bglobal(ly)? remote\b`,
    String.raw`\bremote[ -]global\b`,
    String.raw`\blatam\b`,
    String.raw`\blatin america\b`,
    String.raw`\bsouth america\b`,
    String.raw`\bamericas\b`,
    String.raw`\bbrazil\b`,
    String.raw`\bbrasil\b`,
    String.raw`\bnearshore\b`,
  ]),
  locationNeedsReview: re([
    String.raw`\bon[ -]?site\b`,
    String.raw`\bhybrid\b`,
    String.raw`\bhibrido\b`,
    String.raw`\bpresencial\b`,
    String.raw`\bin[ -]office\b`,
    String.raw`\bno (visa )?sponsorship\b`,
  ]),
  blockedRequirements: re([
    String.raw`\b(security|secret|top secret|ts/sci) clearance\b`,
    String.raw`\bclearance (is )?required\b`,
    String.raw`\brelocation (is )?(required|mandatory)\b`,
  ]),
  scamSignals: re([
    String.raw`\b(application|registration|training|onboarding|processing|placement) fee\b`,
    String.raw`\bpay (a |the )?fee\b`,
    String.raw`\btaxa de (inscricao|treinamento|cadastro)\b`,
    String.raw`\b(send|provide|share) (us )?your (bank|banking) (details|information|account)\b`,
    String.raw`\b(check|cheque) deposit\b`,
    String.raw`\binterviews? (only )?(via|on|through) (telegram|whatsapp|signal|hangouts)\b`,
    String.raw`\b(reshipping|package forwarding|money transfer agent|payment processing agent)\b`,
    String.raw`\b(earn|make) \$?\d[\d,.]* (per|a|/) ?(day|week) from home\b`,
    String.raw`\bcrypto(currency)? (deposit|investment) required\b`,
  ]),
  offTargetRoles: re([
    String.raw`\bintern(ship)?\b`,
    String.raw`\bjunior\b`,
    String.raw`\bjr\.?\b`,
    String.raw`\bentry[ -]level\b`,
    String.raw`\btrainee\b`,
    String.raw`\bestagi(o|ario|aria)\b`,
    String.raw`\bsales (rep|representative|development representative|associate)\b`,
    String.raw`\b(sdr|bdr)\b`,
    String.raw`\bcommission[ -]only\b`,
    String.raw`\btutor\b`,
    String.raw`\btranslator\b`,
    String.raw`\bdata annotat\w*\b`,
    String.raw`\bai trainer\b`,
    String.raw`\brlhf\b`,
    String.raw`\bcontent moderator\b`,
    String.raw`\bcall center\b`,
  ]),
  fields: {
    humanOnly: re([
      String.raw`\bi (certify|attest|confirm|agree|acknowledge|consent)\b`,
      String.raw`\bsignature\b`,
      String.raw`\bassinatura\b`,
      String.raw`\bdeclaro\b`,
      String.raw`\b(terms|privacy policy|privacy notice|arbitration|background check|non[ -]?compete)\b`,
      String.raw`\b(termos|politica de privacidade|consentimento)\b`,
    ]),
    eeo: re([
      String.raw`\bgender\b`,
      String.raw`\bgenero\b`,
      String.raw`\bsex\b`,
      String.raw`\brace\b`,
      String.raw`\braca\b`,
      String.raw`\bethnicity\b`,
      String.raw`\betnia\b`,
      String.raw`\bveteran\b`,
      String.raw`\bdisabilit(y|ies)\b`,
      String.raw`\bdeficiencia\b`,
      String.raw`\bsexual orientation\b`,
      String.raw`\bpronouns?\b`,
    ]),
    workAuthorization: re([
      String.raw`\b(authori[sz]ed|authori[sz]ation|eligible|right) to work\b`,
      String.raw`\bwork (authori[sz]ation|permit)\b`,
      String.raw`\bsponsorship\b`,
      String.raw`\bvisa\b`,
      String.raw`\bcitizenship\b`,
      String.raw`\brelocat\w*\b`,
    ]),
    english: re([String.raw`\benglish\b`, String.raw`\bingles\b`]),
    years: re([String.raw`\byears? of (professional )?experience\b`, String.raw`\bhow many years\b`, String.raw`\banos de experiencia\b`]),
    salary: re([
      String.raw`\bsalary\b`,
      String.raw`\bcompensation\b`,
      String.raw`\b(hourly|desired|expected) (rate|pay)\b`,
      String.raw`\bpay expectations?\b`,
      String.raw`\bpretensao\b`,
      String.raw`\bremuneracao\b`,
      String.raw`\bsalario\b`,
    ]),
    document: re([String.raw`\bcpf\b`, String.raw`\brg\b`, String.raw`\bdocumento?\b`, String.raw`\btax id\b`, String.raw`\bnational id\b`]),
  },
  englishOverclaims: re([String.raw`\bnative\b`, String.raw`\bnativo\b`, String.raw`\bc2\b`, String.raw`\bbilingual\b`, String.raw`\bbilingue\b`, String.raw`\bmother tongue\b`]),
  floorDisclosure: re([String.raw`\bbreak[ -]?even\b`, String.raw`\bpiso\b`, String.raw`\bminimum acceptable\b`, String.raw`\bminimo aceitavel\b`, String.raw`\bwalk[ -]away\b`]),
  privateData: {
    cpf: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/,
    card: /\b(?:\d{4}[ -]?){3}\d{4}\b/,
  },
} as const;

export const EEO_ALLOWED_ANSWERS = [
  "prefer not to say",
  "i prefer not to say",
  "decline to self-identify",
  "decline to answer",
  "i don't wish to answer",
  "i do not wish to answer",
  "prefiro nao informar",
  "prefiro nao responder",
] as const;

/** Valores privados. Só o `.env` preenche; o repositório guarda apenas os nomes das chaves. */
export interface PrivatePolicy {
  /** Piso para contrato (PJ, B2B, 1099, freelance) e para vaga sem tipo: o breakeven, em USD/hora. */
  contractorFloorUsdH: number | null;
  /** Pretensão padrão para contrato, em USD/hora. */
  askUsdH: number | null;
  /** Piso para emprego (CLT, W-2, EOR): o salário-base atual, comparado base com base. */
  employeeFloorBrlMonth: number | null;
  employeeFloorUsdH: number | null;
  /** Pretensão para emprego; sem ela, a pessoa responde salário em vaga de emprego. */
  employeeAskUsdH: number | null;
  /** BRL por USD. Sem valor, salário em reais vai para revisão. */
  usdBrl: number | null;
  eurUsd: number | null;
  gbpUsd: number | null;
  blockedCompanies: string[];
  internalTerms: string[];
  eeoAnswer: string | null;
  /** Padrão do rótulo → resposta aprovada, ex.: {"authori[sz]ed to work": "yes, in brazil"}. */
  workAuthorization: Record<string, string>;
}

const num = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
};
const list = (value: string | undefined): string[] => (value ?? "").split(",").map((item) => item.trim()).filter(Boolean);

export function loadPrivatePolicy(env: Record<string, string | undefined>): PrivatePolicy {
  let workAuthorization: Record<string, string> = {};
  try {
    workAuthorization = env.GUARD_WORK_AUTHORIZATION ? (JSON.parse(env.GUARD_WORK_AUTHORIZATION) as Record<string, string>) : {};
  } catch {
    workAuthorization = {};
  }
  return {
    contractorFloorUsdH: num(env.GUARD_CONTRACTOR_FLOOR_USD_H),
    askUsdH: num(env.GUARD_ASK_USD_H),
    employeeFloorBrlMonth: num(env.GUARD_EMPLOYEE_FLOOR_BRL_MONTH),
    employeeFloorUsdH: num(env.GUARD_EMPLOYEE_FLOOR_USD_H),
    employeeAskUsdH: num(env.GUARD_EMPLOYEE_ASK_USD_H),
    usdBrl: num(env.GUARD_USD_BRL),
    eurUsd: num(env.GUARD_EUR_USD),
    gbpUsd: num(env.GUARD_GBP_USD),
    blockedCompanies: list(env.GUARD_BLOCKED_COMPANIES),
    internalTerms: list(env.GUARD_INTERNAL_TERMS),
    eeoAnswer: env.GUARD_EEO_ANSWER?.trim() || null,
    workAuthorization,
  };
}
