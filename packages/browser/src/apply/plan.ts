import type { FieldKind, FieldQuery, FillPlan, FormField, PlannedField, ResolveField } from "./types.js";

const CV_LABEL = /\b(resume|cv|curr[ií]culo)\b/i;

export interface PlanOptions {
  /** Abaixo disso a resposta vai para revisão (padrão 0,8). */
  minConfidence?: number | undefined;
  /** Confere as respostas antes de preencher (na CLI, `checkAnswers` dos guardrails). Devolve só o que viola. */
  check?: ((answers: Record<string, string>) => Array<{ field: string; detail: string }>) | undefined;
}

const queryType = (kind: FieldKind): FieldQuery["type"] => {
  switch (kind) {
    case "textarea":
    case "select":
    case "radio":
    case "checkbox":
    case "number":
      return kind;
    default:
      return "text";
  }
};

/**
 * Decide o que fazer com cada campo, sem tocar na página (função pura, testável):
 * - anexo: só o CV; qualquer outro anexo fica com a pessoa;
 * - lista pesquisável (combobox): a pessoa preenche (seletor incerto, não se adivinha);
 * - o resto passa pelo resolvedor (perfil, banco, opções, IA, humano);
 * - respostas que os guardrails reprovam não são preenchidas.
 */
export async function planFill(fields: readonly FormField[], resolve: ResolveField, opts: PlanOptions = {}): Promise<FillPlan> {
  const minConfidence = opts.minConfidence ?? 0.8;
  const planned: PlannedField[] = [];

  for (const field of fields) {
    const human = (reason: string): PlannedField => ({
      field,
      action: field.required ? "skip_human" : "skip_optional",
      answer: "",
      resolver: "human",
      confidence: 0,
      needsReview: field.required,
      reason,
    });

    if (field.kind === "file") {
      planned.push(CV_LABEL.test(field.label) ? { field, action: "upload_cv", answer: "", resolver: "profile", confidence: 1, needsReview: false } : human("anexo além do CV: só você"));
      continue;
    }
    if (field.kind === "combobox") {
      planned.push(human("lista pesquisável: preencha à mão"));
      continue;
    }

    let resolved;
    try {
      resolved = await resolve({ label: field.label, type: queryType(field.kind), options: field.options, required: field.required, maxLength: field.maxLength });
    } catch (error) {
      planned.push(human(`erro ao resolver: ${error instanceof Error ? error.message : String(error)}`));
      continue;
    }
    if (!resolved.answer.trim() || resolved.resolver === "human") {
      planned.push(human(resolved.reason ?? "sem resolução automática"));
      continue;
    }
    if (field.maxLength !== undefined && resolved.answer.length > field.maxLength) {
      planned.push(human(`resposta maior que o limite do campo (${field.maxLength})`));
      continue;
    }
    planned.push({ field, action: "fill", answer: resolved.answer, resolver: resolved.resolver, confidence: resolved.confidence, needsReview: resolved.needsReview, reason: resolved.reason });
  }

  // Guardrails de resposta: o que violar não é preenchido.
  if (opts.check) {
    const names = new Map<PlannedField, string>();
    const used = new Map<string, number>();
    for (const item of planned.filter((p) => p.action === "fill")) {
      const count = (used.get(item.field.label) ?? 0) + 1;
      used.set(item.field.label, count);
      names.set(item, count === 1 ? item.field.label : `${item.field.label} #${count}`);
    }
    const answers: Record<string, string> = {};
    for (const [item, name] of names) answers[name] = item.answer;
    const violations = new Map(opts.check(answers).map((v) => [v.field, v.detail]));
    for (const [item, name] of names) {
      const detail = violations.get(name);
      if (detail === undefined) continue;
      item.action = item.field.required ? "skip_human" : "skip_optional";
      item.answer = "";
      item.resolver = "guardrail";
      item.confidence = 0;
      item.needsReview = item.field.required;
      item.reason = detail;
    }
  }

  const pending = planned.filter((p) => p.field.required && (p.action === "skip_human" || p.action === "skip_optional")).map((p) => p.field.label);
  const toReview = planned.filter((p) => (p.action === "fill" || p.action === "upload_cv") && (p.needsReview || p.confidence < minConfidence)).map((p) => p.field.label);
  return { fields: planned, status: pending.length === 0 && toReview.length === 0 ? "READY" : "REVIEW", pending, toReview };
}
