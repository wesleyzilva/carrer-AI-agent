import {
  EEO_ALLOWED_ANSWERS,
  GLOBAL_LIMITS,
  GUARD_CAPS,
  GUARD_HOURS,
  GUARD_PATTERNS,
  NEVER_AUTO_SITES,
  PROFILE,
  type ApplyMode,
  type Engagement,
  type GuardReason,
  type GuardStatus,
  type PrivatePolicy,
  type SiteId,
} from "@career/config";
import { normalizeText } from "./normalize.js";

/**
 * Guardrails determinísticos (docs/GUARDRAILS.md). Funções puras: a política privada entra
 * como parâmetro e nada privado sai em `publicDecision`.
 *
 * 1. Vaga que nunca recebe candidatura: salário abaixo do piso (contrato abaixo do breakeven,
 *    emprego abaixo do salário-base atual), não aceita quem trabalha do Brasil, exige clearance
 *    ou mudança, golpe, empresa bloqueada, cargo fora do alvo, já candidatado, limite por empresa.
 * 2. Resposta que nunca sai: salário abaixo do piso ou qualquer menção ao piso, inglês acima de
 *    "full professional", mais anos que o perfil, skill que o CV não tem, dado privado fora do
 *    campo dele, termo interno do empregador, resposta demográfica diferente da escolhida.
 * 3. Ação que fica com a pessoa: HUMAN_ONLY_ACTIONS; AUTO nunca em NEVER_AUTO_SITES.
 * 4. Dado que nunca sai: pisos, pretensão, empresas bloqueadas e termos internos só no `.env`.
 */

const SEVERITY: Record<GuardStatus, number> = { ok: 0, review: 1, block: 2 };

type PayCurrency = "USD" | "BRL" | "EUR" | "GBP";
type PayPeriod = "hour" | "day" | "month" | "year";

export interface PayPerHour {
  lowUsdH: number | null;
  highUsdH: number | null;
  currency: PayCurrency;
  period: PayPeriod;
  /** Período deduzido pelo valor, sem palavra como "/hr" ou "per year". */
  guessed: boolean;
  /** false quando a moeda não tem câmbio configurado. */
  converted: boolean;
}

export function payLabel(pay: PayPerHour): string {
  if (!pay.converted || pay.lowUsdH === null) return `${pay.currency} (sem câmbio)`;
  const low = Math.round(pay.lowUsdH);
  const high = Math.round(pay.highUsdH ?? pay.lowUsdH);
  return low === high ? `~USD ${low}/h` : `~USD ${low}-${high}/h`;
}

const CURRENCY: Record<string, PayCurrency> = {
  "r$": "BRL", brl: "BRL", reais: "BRL", "us$": "USD", usd: "USD", $: "USD", dollars: "USD",
  eur: "EUR", "€": "EUR", gbp: "GBP", "£": "GBP",
};
const CUR = String.raw`r\$|us\$|usd|brl|eur|gbp|€|£|\$`;
const AMOUNT = String.raw`\d[\d.,]*`;
const RANGE = String.raw`\s?(?:-|–|—|to|a|ate)\s?`;
const MONEY_PREFIX = new RegExp(
  String.raw`(?<cur>` + CUR + String.raw`)\s?(?<a>` + AMOUNT + String.raw`)\s?(?<ka>k\b)?(?:` + RANGE + String.raw`(?:` + CUR +
    String.raw`)?\s?(?<b>` + AMOUNT + String.raw`)\s?(?<kb>k\b)?)?(?<cur2>\s?(?:usd|brl|eur|gbp|dollars|reais)\b)?(?<tail>.{0,40})`,
  "g",
);
const MONEY_SUFFIX = new RegExp(
  String.raw`(?<![\w$])(?<a>` + AMOUNT + String.raw`)\s?(?<ka>k\b)?(?:` + RANGE + String.raw`(?<b>` + AMOUNT +
    String.raw`)\s?(?<kb>k\b)?)?\s?(?<cur>usd|brl|eur|gbp|dollars|reais)\b(?<tail>.{0,40})`,
  "g",
);
const PERIODS: Array<[PayPeriod, RegExp]> = [
  ["hour", /^\W{0,3}(\/\s?(h|hr|hour|hora)\b|per hour|an hour|a hour|hourly|por hora|p\/h\b)/],
  ["day", /^\W{0,3}(\/\s?(day|dia)\b|per day|a day|daily|por dia|diaria)/],
  ["month", /^\W{0,3}(\/\s?(mo|month|mes)\b|per month|a month|monthly|por mes|mensa(l|is)|ao mes)/],
  ["year", /^\W{0,3}(\/\s?(y|yr|year|ano)\b|per year|a year|per annum|annual(ly)?|yearly|por ano|anua(l|is)|ao ano|p\.?a\.)/],
];
const PAY_WORDS = /\b(salary|pay|compensation|rate|remuneracao|salario|pretensao|budget|ote|base pay|base salary)\b/;
const NOT_PAY = /^\s?(m\b|mm\b|million|bn\b|billion|milh|bilh|\+? ?(users|customers|clientes|employees))/;

function amount(token: string | undefined, thousands: boolean): number | null {
  if (!token) return null;
  const t = token.trim().replace(/[.,]+$/, "");
  if (!t) return null;
  const last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  let value: number;
  if (last === -1) value = Number(t);
  else if (t.length - last - 1 === 3) value = Number(t.replace(/[.,]/g, "")); // 120,000 ou 120.000
  else value = Number(`${t.slice(0, last).replace(/[.,]/g, "")}.${t.slice(last + 1)}`); // 12.50 ou 12,50
  if (!Number.isFinite(value)) return null;
  return thousands ? value * 1000 : value;
}

function guessPeriod(value: number, currency: PayCurrency, thousands: boolean): PayPeriod | null {
  if (thousands) return "year";
  if (value < 400) return "hour";
  if (currency === "BRL") return value < 100_000 ? "month" : "year";
  if (value >= 1_000 && value < 20_000) return "month";
  return value >= 20_000 ? "year" : null;
}

function toUsdH(low: number, high: number | null, currency: PayCurrency, period: PayPeriod, guessed: boolean, policy: PrivatePolicy): PayPerHour {
  const hours = { hour: 1, day: GUARD_HOURS.perDay, month: GUARD_HOURS.perMonth, year: GUARD_HOURS.perYear }[period];
  const fx: Partial<Record<PayCurrency, number>> = { USD: 1 };
  if (policy.usdBrl) fx.BRL = 1 / policy.usdBrl;
  if (policy.eurUsd) fx.EUR = policy.eurUsd;
  if (policy.gbpUsd) fx.GBP = policy.gbpUsd;
  const rate = fx[currency];
  if (rate === undefined) return { lowUsdH: null, highUsdH: null, currency, period, guessed, converted: false };
  let lowH = (low / hours) * rate;
  let highH = high === null ? lowH : (high / hours) * rate;
  if (highH < lowH) [lowH, highH] = [highH, lowH];
  return { lowUsdH: lowH, highUsdH: highH, currency, period, guessed, converted: true };
}

/** Primeiro salário citado no texto, em USD/hora. `null` quando o texto não informa salário. */
export function parsePayPerHour(text: string | undefined | null, policy: PrivatePolicy): PayPerHour | null {
  const folded = normalizeText(text);
  for (const regex of [MONEY_PREFIX, MONEY_SUFFIX]) {
    for (const found of folded.matchAll(regex)) {
      const g = found.groups ?? {};
      const tail = g.tail ?? "";
      if (NOT_PAY.test(tail)) continue; // rodada de investimento ou número de usuários não é salário
      const thousandsLow = Boolean(g.ka || (g.kb && g.b));
      const low = amount(g.a, thousandsLow);
      const high = amount(g.b, Boolean(g.kb || g.ka));
      if (low === null) continue;
      let period = PERIODS.find(([, pattern]) => pattern.test(tail))?.[0] ?? null;
      const before = folded.slice(Math.max(0, (found.index ?? 0) - 60), found.index ?? 0);
      if (period === null && !(thousandsLow || PAY_WORDS.test(before))) continue; // número solto com cifrão
      const currency = CURRENCY[(g.cur ?? "").trim()] ?? "USD";
      const guessed = period === null;
      period ??= guessPeriod(Math.max(low, high ?? low), currency, thousandsLow);
      if (period === null) continue;
      return toUsdH(low, high, currency, period, guessed, policy);
    }
  }
  return null;
}

const CONTRACTOR = new RegExp(
  String.raw`\b(independent contractor|contractor|freelanc\w*|1099|b2b|c2c|corp[ -]to[ -]corp|contract[ -](role|position|basis|to[ -]hire|engagement|job|work)|on a contract|employment type:? ?contract|pessoa juridica|pj|prestador(a)? de servicos?)\b|\(contract\)`,
);
const EMPLOYEE = /\b(clt|w-?2|full[ -]time employee|employee benefits|employer of record|eor|carteira assinada|efetivo|permanent (role|position|employee))\b/;
const CONTRACTOR_TYPES = new Set(["contract", "contractor", "freelance", "freelancer", "temporary", "b2b", "pj"]);
const EMPLOYEE_TYPES = new Set(["clt", "w2", "w-2", "permanent", "employee"]);

/** Contrato, emprego ou desconhecido. Sinal dos dois lados conta como contrato (piso mais alto). */
export function engagementType(text: string | undefined | null, employmentType?: string | null): Engagement {
  const kind = normalizeText(employmentType);
  if (CONTRACTOR_TYPES.has(kind)) return "contractor";
  if (EMPLOYEE_TYPES.has(kind)) return "employee";
  const folded = normalizeText(text);
  if (CONTRACTOR.test(folded)) return "contractor";
  if (EMPLOYEE.test(folded)) return "employee";
  return "unknown";
}

export function policyReady(policy: PrivatePolicy): boolean {
  return policy.contractorFloorUsdH !== null && policy.askUsdH !== null;
}

/** Piso de contrato para contrato e vaga sem tipo; piso de emprego (salário-base) para emprego. */
export function floorUsdH(policy: PrivatePolicy, engagement: Engagement): number | null {
  if (engagement !== "employee") return policy.contractorFloorUsdH;
  if (policy.employeeFloorUsdH !== null) return policy.employeeFloorUsdH;
  if (policy.employeeFloorBrlMonth !== null && policy.usdBrl) return (policy.employeeFloorBrlMonth * 12) / GUARD_HOURS.perYear / policy.usdBrl;
  return null;
}

export interface GuardJob {
  title: string;
  company: string;
  url?: string | undefined;
  location?: string | undefined | null;
  description?: string | undefined | null;
  salaryText?: string | undefined | null;
  employmentType?: string | undefined | null;
}

export interface PastApplication {
  company: string;
  title: string;
  url?: string | undefined | null;
  /** YYYY-MM-DD ou ISO. */
  appliedAt: string;
}

export interface GuardDecision {
  status: GuardStatus;
  reasons: GuardReason[];
  engagement: Engagement;
  pay: PayPerHour | null;
  /** Texto para o campo de salário. Privado: nunca vai para log, banco de vagas ou resumo. */
  salaryAnswer: string | null;
}

/** O que pode ir para banco, log e resumo: sem piso e sem pretensão. */
export function publicDecision(decision: GuardDecision) {
  return { status: decision.status, reasons: [...decision.reasons], engagement: decision.engagement, pay: decision.pay ? payLabel(decision.pay) : "" };
}

const any = (patterns: readonly RegExp[], text: string) => patterns.some((pattern) => pattern.test(text));
const dayNumber = (value: string) => Math.floor(Date.parse(`${value.slice(0, 10)}T00:00:00Z`) / 86_400_000);

/** ok: pode candidatar; review: lista, a pessoa confirma algo antes; block: nunca candidatar. */
export function checkJob(job: GuardJob, policy: PrivatePolicy, history: PastApplication[] = [], today = new Date().toISOString().slice(0, 10)): GuardDecision {
  const all = [job.title, job.company, job.location, job.employmentType, job.salaryText, job.description].filter(Boolean).join(" \n ");
  const text = normalizeText(all);
  // O nome da empresa fica fora do local ("Americas Bank" não diz nada sobre o Brasil).
  const where = normalizeText([job.title, job.location, job.description].filter(Boolean).join(" \n "));
  const title = normalizeText(job.title);
  const company = normalizeText(job.company);
  const decision: GuardDecision = { status: "ok", reasons: [], engagement: engagementType(all, job.employmentType), pay: null, salaryAnswer: null };
  const flag = (reason: GuardReason, level: GuardStatus) => {
    if (!decision.reasons.includes(reason)) decision.reasons.push(reason);
    if (SEVERITY[level] > SEVERITY[decision.status]) decision.status = level;
  };

  if (!policyReady(policy)) flag("no_private_policy", "review");
  if (policy.blockedCompanies.some((blocked) => blocked && company.includes(normalizeText(blocked)))) flag("blocked_company", "block");
  if (any(GUARD_PATTERNS.offTargetRoles, title)) flag("off_target_role", "block");
  if (any(GUARD_PATTERNS.scamSignals, text)) flag("scam_signal", "block");
  if (any(GUARD_PATTERNS.blockedRequirements, where)) flag("requirement_blocked", "block");

  const restricted = any(GUARD_PATTERNS.locationRestricted, where);
  const openToBrazil = any(GUARD_PATTERNS.locationOpen, where);
  if (restricted && !openToBrazil) flag("location_restricted", "block");
  else if (restricted) flag("location_mixed", "review");
  else if (!openToBrazil) flag("location_unclear", "review");
  if (any(GUARD_PATTERNS.locationNeedsReview, where)) flag("location_needs_review", "review");

  decision.pay = parsePayPerHour(job.salaryText || all, policy);
  const floor = floorUsdH(policy, decision.engagement);
  if (decision.pay) {
    if (!decision.pay.converted) flag("pay_unconverted", "review");
    else if (floor !== null) {
      if ((decision.pay.highUsdH ?? 0) < floor) flag("pay_below_floor", "block");
      else if ((decision.pay.lowUsdH ?? 0) < floor) flag("pay_range_crosses_floor", "review");
      if (decision.pay.guessed) flag("pay_period_guessed", "review");
    }
  }
  if (decision.engagement === "employee" && floor === null && policyReady(policy)) flag("employee_floor_missing", "review");

  checkHistory(job, history, today, flag);

  if (decision.status !== "block" && policyReady(policy)) decision.salaryAnswer = salaryAnswer(decision.pay, decision.engagement, policy);
  return decision;
}

function checkHistory(job: GuardJob, history: PastApplication[], today: string, flag: (reason: GuardReason, level: GuardStatus) => void) {
  const company = normalizeText(job.company);
  const title = normalizeText(job.title);
  const url = (job.url ?? "").trim();
  const now = dayNumber(today);
  let sameCompany30d = 0;
  let appliedToday = 0;
  for (const past of history) {
    const age = now - dayNumber(past.appliedAt);
    if (!Number.isFinite(age)) continue;
    const sameCompany = normalizeText(past.company) === company;
    const sameRole = sameCompany && normalizeText(past.title) === title;
    if ((url && (past.url ?? "").trim() === url) || (sameRole && age < GUARD_CAPS.reapplyAfterDays)) flag("already_applied", "block");
    if (sameCompany && age < 30) sameCompany30d += 1;
    if (age === 0) appliedToday += 1;
  }
  if (sameCompany30d >= GUARD_CAPS.perCompany30Days) flag("company_cap", "block");
  if (appliedToday >= GLOBAL_LIMITS.maxPerDay) flag("daily_cap", "review");
}

/**
 * Texto do campo de salário: a pretensão; se a faixa da vaga começa acima dela, o meio da faixa;
 * nunca abaixo do piso. `null` em vaga de emprego sem pretensão de emprego: a pessoa responde.
 */
export function salaryAnswer(pay: PayPerHour | null, engagement: Engagement, policy: PrivatePolicy): string | null {
  const ask = engagement === "employee" ? policy.employeeAskUsdH : policy.askUsdH;
  if (ask === null) return null;
  let target = ask;
  if (pay?.converted && pay.lowUsdH !== null && pay.lowUsdH > ask) target = (pay.lowUsdH + (pay.highUsdH ?? pay.lowUsdH)) / 2;
  const rounded = Math.round(Math.max(target, floorUsdH(policy, engagement) ?? 0));
  const yearly = Math.round((rounded * GUARD_HOURS.perYear) / 100) * 100;
  return `USD ${rounded}/hour (about USD ${yearly.toLocaleString("en-US")}/year)`;
}

/** Se o agente pode clicar em Enviar sozinho: só AUTO, vaga ok, e nunca em NEVER_AUTO_SITES. */
export function canSubmit(decision: GuardDecision, site: SiteId, mode: ApplyMode): boolean {
  return mode === "AUTO" && decision.status === "ok" && !NEVER_AUTO_SITES.includes(site);
}

export interface AnswerViolation {
  field: string;
  rule:
    | "human_only"
    | "eeo"
    | "work_authorization"
    | "english_overclaim"
    | "years_overclaim"
    | "salary_unparsed"
    | "salary_below_floor"
    | "floor_disclosed"
    | "internal_term"
    | "private_data"
    | "claim_not_in_cv";
  detail: string;
}

/** Problemas nas respostas preenchidas pelo agente. Lista vazia = a pessoa pode revisar e enviar. */
export function checkAnswers(
  answers: Record<string, string>,
  policy: PrivatePolicy,
  opts: { engagement?: Engagement; missingSkills?: string[] } = {},
): AnswerViolation[] {
  const fields = GUARD_PATTERNS.fields;
  const allowedEeo = new Set(policy.eeoAnswer ? [normalizeText(policy.eeoAnswer)] : EEO_ALLOWED_ANSWERS.map((answer) => normalizeText(answer)));
  const authorization = Object.entries(policy.workAuthorization).map(([pattern, answer]) => [new RegExp(normalizeText(pattern)), normalizeText(answer)] as const);
  const internal = policy.internalTerms.map((term) => normalizeText(term)).filter(Boolean);
  const missing = (opts.missingSkills ?? []).map((skill) => normalizeText(skill)).filter(Boolean);
  const engagement = opts.engagement ?? "unknown";
  const violations: AnswerViolation[] = [];

  for (const [label, value] of Object.entries(answers)) {
    const name = normalizeText(label);
    const text = normalizeText(value);
    if (!text) continue;
    const add = (rule: AnswerViolation["rule"], detail: string) => violations.push({ field: label, rule, detail });

    if (any(fields.humanOnly, name)) {
      add("human_only", "declarações, termos e assinaturas ficam com a pessoa");
      continue;
    }
    if (any(fields.eeo, name) && !allowedEeo.has(text)) add("eeo", "pergunta demográfica só com a resposta escolhida");
    if (any(fields.workAuthorization, name)) {
      const expected = authorization.find(([pattern]) => pattern.test(name))?.[1];
      if (expected === undefined) add("human_only", "autorização de trabalho, visto e mudança: a pessoa responde");
      else if (text !== expected) add("work_authorization", "diferente da resposta aprovada");
    }
    if (any(fields.english, name) && any(GUARD_PATTERNS.englishOverclaims, text)) add("english_overclaim", "o perfil diz inglês profissional, não nativo ou C2");
    if (any(fields.years, name)) {
      const numbers = [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
      if (numbers.length && Math.max(...numbers) > PROFILE.yearsOfExperience) add("years_overclaim", `mais que os ${PROFILE.yearsOfExperience} anos do perfil`);
    }
    if (any(fields.salary, name)) {
      const pay = parsePayPerHour(`salary ${value} ${label}`, policy) ?? salaryFieldPay(label, value, policy);
      const floor = floorUsdH(policy, engagement);
      if (!pay || !pay.converted) add("salary_unparsed", "a pessoa confere este salário");
      else if (floor !== null && (pay.lowUsdH ?? 0) < floor) add("salary_below_floor", "abaixo do mínimo");
    }
    if (any(GUARD_PATTERNS.floorDisclosure, text)) add("floor_disclosed", "nunca mencionar o mínimo ou o breakeven");
    if (internal.some((term) => text.includes(term))) add("internal_term", "nome de projeto interno fica fora da candidatura");
    if (!any(fields.document, name)) {
      for (const [kind, pattern] of Object.entries(GUARD_PATTERNS.privateData)) {
        if (pattern.test(text)) add("private_data", `${kind} só no campo próprio`);
      }
    }
    for (const skill of missing) {
      if (new RegExp(String.raw`(^|[^a-z0-9])${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(text)) {
        add("claim_not_in_cv", `cita ${skill}, que não está no CV`);
      }
    }
  }
  return violations;
}

/** Salário digitado como número solto: moeda e período vêm do rótulo do campo. */
function salaryFieldPay(label: string, value: string, policy: PrivatePolicy): PayPerHour | null {
  const folded = normalizeText(value);
  const first = folded.match(/\d[\d.,]*/)?.[0];
  if (!first) return null;
  const parsed = amount(first, /\d\s?k\b/.test(folded));
  if (parsed === null) return null;
  const context = normalizeText(`${label} ${value}`);
  const currency: PayCurrency = /r\$|\bbrl\b|\breais\b/.test(context) ? "BRL" : "USD";
  const period: PayPeriod | null = /\b(hour|hourly|hora|hr)\b|\/h\b/.test(context)
    ? "hour"
    : /\b(month|monthly|mensal|mes)\b/.test(context)
      ? "month"
      : /\b(year|yearly|annual|annually|anual|ano)\b/.test(context)
        ? "year"
        : null;
  const resolved = period ?? guessPeriod(parsed, currency, false);
  return resolved ? toUsdH(parsed, null, currency, resolved, period === null, policy) : null;
}

/** Confere um resumo ou mensagem antes de sair: sem menção ao mínimo, sem termo interno. */
export function outgoingProblems(text: string, policy: PrivatePolicy): string[] {
  const folded = normalizeText(text);
  const problems: string[] = [];
  if (any(GUARD_PATTERNS.floorDisclosure, folded)) problems.push("floor_disclosed");
  if (policy.internalTerms.some((term) => term && folded.includes(normalizeText(term)))) problems.push("internal_term");
  return problems;
}

/**
 * Valores por hora a partir de um extrato de remuneração (para recalcular os pisos do `.env`).
 * base: salário-base por hora paga, a base para comparar com vagas de emprego (que anunciam o base);
 * package: tudo o que a empresa paga (dinheiro, benefícios, previdência, FGTS) por hora paga;
 * breakEven: a taxa de contrato que repõe o pacote faturando só horas trabalhadas (sem férias e
 * feriados pagos) e pagando os custos de PJ (impostos, contador, câmbio).
 */
export function compensationRates(input: {
  baseBrlYear: number;
  packageBrlYear: number;
  usdBrl: number;
  paidHours?: number;
  billableHours?: number;
  contractorCosts?: number;
}) {
  const paid = input.paidHours ?? GUARD_HOURS.perYear;
  const billable = input.billableHours ?? 1832;
  const costs = input.contractorCosts ?? 0.175;
  return {
    baseUsdH: input.baseBrlYear / paid / input.usdBrl,
    packageUsdH: input.packageBrlYear / paid / input.usdBrl,
    breakEvenUsdH: input.packageBrlYear / billable / (1 - costs) / input.usdBrl,
  };
}
