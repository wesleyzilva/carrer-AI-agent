import { ATS_FORM_MODE, type ApplyMode, type AtsFormSite } from "@career/config";
import type { BlockReason, Repos } from "@career/db";
import { detectBlock } from "../blocks.js";
import { humanGoto } from "../human.js";
import { Recorder } from "../recorder.js";
import { openSession } from "../session.js";
import { extractFields } from "./extract.js";
import { fillPlan, type FillOutcome } from "./fill.js";
import { toInventory, writeInventory } from "./inventory.js";
import { planFill, type PlanOptions } from "./plan.js";
import { atsFormSiteFromUrl, formUrl } from "./site.js";
import type { FillPlan, ResolveField } from "./types.js";

export interface FillJob {
  id: number;
  url: string;
  company: string;
  title: string;
  language: "pt" | "en";
}

export interface FillOptions {
  resolve: ResolveField;
  check?: PlanOptions["check"];
  cvPath?: string | undefined;
  headless?: boolean | undefined;
  /** Fase 1: sempre DRY_RUN. Qualquer outro valor é rebaixado para DRY_RUN. */
  mode?: ApplyMode | undefined;
}

export interface FillReport {
  site: AtsFormSite;
  mode: ApplyMode;
  runId: number;
  /** BLOCKED: captcha, login, formulário não reconhecido. */
  outcome: "READY" | "REVIEW" | "BLOCKED";
  blockReason?: BlockReason | undefined;
  plan?: FillPlan | undefined;
  fill?: FillOutcome | undefined;
  screenshot?: string | undefined;
  /** Inventário dos campos (data/forms/run<N>.json), para `pnpm career teach <run>`. */
  inventory?: string | undefined;
  url: string;
}

/** Modo efetivo: nunca acima do máximo do ATS em ATS_FORM_MODE (fase 1: DRY_RUN). */
export function effectiveFormMode(site: AtsFormSite, requested?: ApplyMode): ApplyMode {
  const order: ApplyMode[] = ["DRY_RUN", "ASSISTED", "AUTO"];
  return order[Math.min(order.indexOf(requested ?? "DRY_RUN"), order.indexOf(ATS_FORM_MODE[site]))]!;
}

/**
 * Abre o formulário da vaga, lê os campos, resolve cada um (perfil, banco, opções, IA) e preenche.
 * Tira screenshot do formulário preenchido. Não envia: na fase 1 não existe caminho de envio.
 */
export async function fillFormAction(repos: Repos, job: FillJob, opts: FillOptions): Promise<FillReport> {
  const site = atsFormSiteFromUrl(job.url);
  if (!site) throw new Error(`sem adaptador de formulário para ${job.url} (suportados: Greenhouse, Lever, Ashby)`);
  const mode = effectiveFormMode(site, opts.mode);
  const url = formUrl(site, job.url);
  const rec = new Recorder(repos, site, "fill", mode, job.id);
  const base = { site, mode, runId: rec.runId, url };

  const browser = await openSession(site, { headless: opts.headless });
  const page = browser.pages()[0] ?? (await browser.newPage());
  try {
    await humanGoto(page, url);
    rec.mark("navigate:form", undefined, page.url());

    const block = await detectBlock(page);
    if (block && block !== "login_required") {
      await rec.blocked(page, block, "form:open");
      rec.finish("BLOCKED", { blockReason: block });
      return { ...base, outcome: "BLOCKED", blockReason: block };
    }

    const fields = await extractFields(page);
    if (fields.length === 0) {
      await rec.blocked(page, "selector_missing", "form:extract", "nenhum campo de formulário reconhecido nesta página");
      rec.finish("BLOCKED", { blockReason: "selector_missing" });
      return { ...base, outcome: "BLOCKED", blockReason: "selector_missing" };
    }
    rec.mark("form:extract", `${fields.length} campos`);

    const plan = await planFill(fields, opts.resolve, { check: opts.check });
    rec.mark("form:plan", `${plan.status}: ${plan.pending.length} pendentes, ${plan.toReview.length} para revisar`);
    // Guarda os campos identificados antes de preencher: se algo falhar, você ainda pode respondê-los.
    const inventory = writeInventory(toInventory({ runId: rec.runId, jobId: job.id, company: job.company, title: job.title, url: job.url, site, language: job.language }, plan));

    const fill = await fillPlan(page, plan, { cvPath: opts.cvPath });
    for (const failure of fill.failed) rec.skip("form:fill", failure);
    const screenshot = await rec.evidence(page, "form-filled");
    rec.mark("form:filled", `${fill.filled} preenchidos, ${fill.failed.length} falhas`);

    const outcome = plan.status === "READY" && fill.failed.length === 0 ? "READY" : "REVIEW";
    rec.finish(outcome === "READY" ? "OK" : "WAITING_HUMAN", { summary: { fields: fields.length, filled: fill.filled, pending: plan.pending.length, toReview: plan.toReview.length, failed: fill.failed.length, mode } });
    return { ...base, outcome, plan, fill, screenshot, inventory };
  } catch (error) {
    await rec.error(page, "fill", error);
    rec.finish("FAILED", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  } finally {
    await browser.close().catch(() => undefined);
  }
}
