import type { Page } from "playwright";
import { humanClick, humanType, pause } from "../human.js";
import type { FillPlan, PlannedField } from "./types.js";

export interface FillOutcome {
  filled: number;
  /** Campos que o plano mandava preencher e não deram certo (rótulo + motivo). */
  failed: string[];
}

const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const byKey = (page: Page, key: string) => page.locator(`[data-career-field="${key}"]`).first();

async function fillOne(page: Page, item: PlannedField, cvPath: string | undefined): Promise<void> {
  const { field, answer } = item;
  if (item.action === "upload_cv") {
    if (!cvPath) throw new Error("CV não configurado (CV_PDF_EN / CV_PDF_PT no .env)");
    await byKey(page, field.key).setInputFiles(cvPath);
    return;
  }
  switch (field.kind) {
    case "select": {
      const loc = byKey(page, field.key);
      await loc.selectOption({ label: answer }).catch(() => loc.selectOption(answer));
      return;
    }
    case "radio":
    case "checkbox": {
      if (field.options && field.optionKeys) {
        const wanted = field.kind === "checkbox" ? answer.split(/[;,]/).map(normalize) : [normalize(answer)];
        let hit = 0;
        for (const [i, label] of field.options.entries()) {
          if (!wanted.includes(normalize(label))) continue;
          const key = field.optionKeys[i];
          if (key) await humanClick(page, byKey(page, key));
          hit += 1;
        }
        if (hit === 0) throw new Error(`opção "${answer}" não existe no grupo`);
        return;
      }
      if (/^(yes|sim|true)$/i.test(answer.trim())) await humanClick(page, byKey(page, field.key));
      return;
    }
    default: {
      const loc = byKey(page, field.key);
      await loc.scrollIntoViewIfNeeded();
      // Texto longo é colado (digitar 900 caracteres levaria minutos); curto é digitado com cadência humana.
      if (answer.length > 300) {
        await loc.click();
        await loc.fill(answer);
        await pause(300, 800);
      } else {
        await humanType(loc, answer, { clear: true });
      }
    }
  }
}

/** Preenche o que o plano manda. Nunca envia: não existe clique em Enviar neste módulo. */
export async function fillPlan(page: Page, plan: FillPlan, opts: { cvPath?: string | undefined } = {}): Promise<FillOutcome> {
  const out: FillOutcome = { filled: 0, failed: [] };
  for (const item of plan.fields) {
    if (item.action !== "fill" && item.action !== "upload_cv") continue;
    try {
      await fillOne(page, item, opts.cvPath);
      out.filled += 1;
    } catch (error) {
      out.failed.push(`${item.field.label}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
    await pause(250, 800);
  }
  return out;
}
