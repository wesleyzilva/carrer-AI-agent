const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    const c = code.toLowerCase();
    if (c.startsWith("#x")) return String.fromCodePoint(Number.parseInt(c.slice(2), 16));
    if (c.startsWith("#")) return String.fromCodePoint(Number(c.slice(1)));
    return ENTITIES[c] ?? match;
  });
}

/** HTML para texto simples (o Greenhouse escapa o HTML uma vez, então decodifica antes e depois). */
export function htmlToText(html: string | null | undefined, maxLength = 6000): string {
  if (!html) return "";
  const text = decodeEntities(
    decodeEntities(html)
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<(br|\/p|\/li|\/h\d|\/div|\/ul)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n[\s]*/g, "\n")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

export type PayPeriodWord = "hour" | "day" | "month" | "year";

/** "annual", "per-year-salary", "1 YEAR", "hourly" → year/hour/... */
export function periodWord(raw: string | null | undefined): PayPeriodWord | null {
  const t = (raw ?? "").toLowerCase();
  if (/hour|hr\b/.test(t)) return "hour";
  if (/day|daily/.test(t)) return "day";
  if (/month/.test(t)) return "month";
  if (/year|annual|yr\b/.test(t)) return "year";
  return null;
}

/** Linha de salário que os guardrails sabem ler: "USD 120000-150000 per year". */
export function salaryLine(
  currency: string | null | undefined,
  min: number | null | undefined,
  max: number | null | undefined,
  period: PayPeriodWord | null,
): string | undefined {
  const low = min && min > 0 ? min : max && max > 0 ? max : null;
  const high = max && max > 0 ? max : low;
  if (low === null) return undefined;
  const range = high !== null && high !== low ? `${low}-${high}` : `${low}`;
  return `${(currency || "USD").toUpperCase()} ${range}${period ? ` per ${period}` : ""}`;
}

/** Fatos estruturados da fonte no topo da descrição, para os guardrails relerem a vaga salva. */
export function withFacts(description: string, facts: { employmentType?: string | null | undefined; salary?: string | null | undefined }): string {
  const lines = [facts.employmentType ? `Employment type: ${facts.employmentType}` : "", facts.salary ? `Salary: ${facts.salary}` : ""].filter(Boolean);
  return [...lines, description].filter(Boolean).join("\n");
}

const OPEN_TO_BRAZIL = /\b(worldwide|anywhere|global|latam|latin america|south america|americas|brazil|brasil)\b/i;

/**
 * Elegibilidade a partir de uma lista de países ou regiões da fonte.
 * Lista vazia ou ausente: `undefined`. Alguma região aberta ao Brasil: `true`. Só outras: `false`.
 */
export function eligibilityFromRegions(regions: readonly string[] | string | null | undefined): boolean | undefined {
  const list = (Array.isArray(regions) ? regions : String(regions ?? "").split(/[,;|/]|\bor\b/i)).map((r) => r.trim()).filter(Boolean);
  if (list.length === 0) return undefined;
  return list.some((region) => OPEN_TO_BRAZIL.test(region));
}

export const isOpenToBrazil = (text: string | null | undefined) => OPEN_TO_BRAZIL.test(text ?? "");
