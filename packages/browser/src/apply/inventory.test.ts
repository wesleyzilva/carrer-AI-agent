import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readInventory, teachCandidates, toInventory, writeInventory } from "./inventory.js";
import { planFill } from "./plan.js";
import type { FormField, ResolveField } from "./types.js";

const f = (over: Partial<FormField> & Pick<FormField, "label" | "kind">): FormField => ({ key: `k_${over.label}`, required: false, ...over });
const resolve: ResolveField = async (q) => {
  if (q.label === "Email") return { answer: "segredo@exemplo.com", resolver: "profile", confidence: 0.95, needsReview: false };
  if (q.label === "Why us?") return { answer: "Texto da IA", resolver: "llm", confidence: 0.65, needsReview: true };
  return { answer: "", resolver: "human", confidence: 0, needsReview: true, reason: "sem resolução automática" };
};
const meta = { runId: 7, jobId: 3, company: "Stripe", title: "TPM", url: "https://job-boards.greenhouse.io/stripe/jobs/1", site: "greenhouse", language: "en" as const };

describe("inventário e teach", () => {
  it("grava e lê o inventário, sem guardar a resposta de campo do perfil", async () => {
    const plan = await planFill([f({ label: "Email", kind: "email", required: true }), f({ label: "Why us?", kind: "textarea", required: true })], resolve);
    const dir = mkdtempSync(join(tmpdir(), "forms-"));
    const file = writeInventory(toInventory(meta, plan), dir);
    expect(readFileSync(file, "utf8")).not.toContain("segredo@exemplo.com");
    const back = readInventory(7, dir);
    expect(back?.company).toBe("Stripe");
    expect(back?.fields.find((x) => x.label === "Why us?")?.answer).toBe("Texto da IA");
    expect(back?.fields.find((x) => x.label === "Email")?.answer).toBeUndefined();
    expect(readInventory(99, dir)).toBeNull();
  });

  it("teach pergunta só o que importa: obrigatório sem resposta e texto de IA; nunca anexo, combobox, consentimento ou guardrail", async () => {
    const plan = await planFill(
      [
        f({ label: "Why us?", kind: "textarea", required: true }),
        f({ label: "Describe a hard migration", kind: "textarea", required: true }),
        f({ label: "Nickname", kind: "text" }),
        f({ label: "Cover letter", kind: "file", required: true }),
        f({ label: "School", kind: "combobox", required: true }),
        f({ label: "I agree to the privacy policy", kind: "checkbox", required: true }),
        f({ label: "Gender", kind: "text", required: true }),
      ],
      resolve,
      { check: () => [] },
    );
    const inv = toInventory(meta, plan);
    inv.fields.find((x) => x.label === "Gender")!.resolver = "guardrail";
    expect(teachCandidates(inv).map((x) => x.label)).toEqual(["Why us?", "Describe a hard migration"]);
    expect(teachCandidates(inv, { all: true }).map((x) => x.label)).toEqual(["Why us?", "Describe a hard migration", "Nickname"]);
  });
});
