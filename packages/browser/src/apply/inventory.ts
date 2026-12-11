import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FieldKind, FillAction, FillPlan, PlanStatus } from "./types.js";

/**
 * Inventário dos campos que o agente identificou no formulário, guardado por execução em data/forms/run<N>.json
 * (fora do git). Serve para você responder os que ficaram pendentes (`pnpm career teach <run>`).
 * Não guarda a resposta de campos do perfil (e-mail, telefone, salário): só texto vindo da IA ou do banco.
 */
export interface InventoryField {
  label: string;
  kind: FieldKind;
  required: boolean;
  options?: string[] | undefined;
  action: FillAction;
  resolver: string;
  confidence: number;
  needsReview: boolean;
  reason?: string | undefined;
  /** Só resolver llm ou bank. */
  answer?: string | undefined;
}

export interface FormInventory {
  runId: number;
  jobId: number;
  company: string;
  title: string;
  url: string;
  site: string;
  language: "pt" | "en";
  savedAt: string;
  status: PlanStatus;
  fields: InventoryField[];
}

export const formsDir = (): string => resolve(process.cwd(), process.env["FORMS_DIR"] ?? "./data/forms");

export function toInventory(meta: Omit<FormInventory, "fields" | "status" | "savedAt">, plan: FillPlan): FormInventory {
  return {
    ...meta,
    status: plan.status,
    savedAt: new Date().toISOString(),
    fields: plan.fields.map((p) => ({
      label: p.field.label,
      kind: p.field.kind,
      required: p.field.required,
      options: p.field.options,
      action: p.action,
      resolver: p.resolver,
      confidence: p.confidence,
      needsReview: p.needsReview,
      reason: p.reason,
      answer: p.resolver === "llm" || p.resolver === "bank" ? p.answer : undefined,
    })),
  };
}

export function writeInventory(inv: FormInventory, dir = formsDir()): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `run${inv.runId}.json`);
  writeFileSync(file, JSON.stringify(inv, null, 2), "utf8");
  return file;
}

export function readInventory(runId: number, dir = formsDir()): FormInventory | null {
  const file = join(dir, `run${runId}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as FormInventory) : null;
}

/** Declarações, termos e consentimentos ficam sempre com a pessoa: nunca entram no banco de respostas. */
const HUMAN_ONLY_LABEL = /\b(agree|consent|privacy|terms|acknowledge|declare|certify|concordo|aceito|termos|privacidade|declaro)\b/i;

/**
 * Campos que vale perguntar a você: obrigatórios sem resposta e texto de IA/banco ainda não aprovado.
 * Fora: anexos, listas pesquisáveis, o que os guardrails barraram (configure no .env) e consentimentos.
 * `all` inclui os opcionais sem resposta.
 */
export function teachCandidates(inv: FormInventory, opts: { all?: boolean | undefined } = {}): InventoryField[] {
  return inv.fields.filter((f) => {
    if (f.kind === "file" || f.kind === "combobox" || f.resolver === "guardrail" || HUMAN_ONLY_LABEL.test(f.label)) return false;
    if (f.action === "fill") return f.needsReview && (f.resolver === "llm" || f.resolver === "bank");
    if (f.action === "skip_human") return true;
    return f.action === "skip_optional" && opts.all === true;
  });
}
