import { describe, expect, it } from "vitest";
import { EXTRACT_SCRIPT } from "./extract.js";
import { effectiveFormMode } from "./action.js";
import { planFill } from "./plan.js";
import { atsFormSiteFromUrl, formUrl } from "./site.js";
import type { FormField, ResolveField } from "./types.js";

const f = (over: Partial<FormField> & Pick<FormField, "label" | "kind">): FormField => ({ key: `k_${over.label}`, required: false, ...over });

// Resolvedor de mentira: responde por rótulo.
const resolver =
  (table: Record<string, { answer: string; resolver?: string; confidence?: number; needsReview?: boolean }>): ResolveField =>
  async (q) => {
    const hit = table[q.label];
    if (!hit) return { answer: "", resolver: "human", confidence: 0, needsReview: true, reason: "sem resolução automática" };
    return { answer: hit.answer, resolver: hit.resolver ?? "profile", confidence: hit.confidence ?? 0.95, needsReview: hit.needsReview ?? false };
  };

describe("planFill", () => {
  it("tudo resolvido com confiança alta → READY, com CV anexado", async () => {
    const plan = await planFill(
      [f({ label: "First name", kind: "text", required: true }), f({ label: "Resume/CV", kind: "file", required: true }), f({ label: "LinkedIn Profile", kind: "url" })],
      resolver({ "First name": { answer: "Wesley" }, "LinkedIn Profile": { answer: "https://linkedin.com/in/x" } }),
    );
    expect(plan.status).toBe("READY");
    expect(plan.fields.map((p) => p.action)).toEqual(["fill", "upload_cv", "fill"]);
    expect(plan.pending).toEqual([]);
  });

  it("obrigatório sem resposta fica pendente; opcional sem resposta é pulado", async () => {
    const plan = await planFill([f({ label: "Why us?", kind: "textarea", required: true }), f({ label: "Pronouns", kind: "text" })], resolver({}));
    expect(plan.status).toBe("REVIEW");
    expect(plan.pending).toEqual(["Why us?"]);
    expect(plan.fields.map((p) => p.action)).toEqual(["skip_human", "skip_optional"]);
  });

  it("texto gerado por IA (needsReview) preenche, mas o plano pede revisão", async () => {
    const plan = await planFill([f({ label: "Why us?", kind: "textarea", required: true })], resolver({ "Why us?": { answer: "Because...", resolver: "llm", confidence: 0.65, needsReview: true } }));
    expect(plan.fields[0]?.action).toBe("fill");
    expect(plan.status).toBe("REVIEW");
    expect(plan.toReview).toEqual(["Why us?"]);
  });

  it("anexo que não é CV e lista pesquisável ficam com a pessoa", async () => {
    const plan = await planFill([f({ label: "Cover letter", kind: "file", required: true }), f({ label: "Country", kind: "combobox", required: true })], resolver({}));
    expect(plan.fields.map((p) => p.action)).toEqual(["skip_human", "skip_human"]);
    expect(plan.pending).toEqual(["Cover letter", "Country"]);
  });

  it("resposta maior que o limite do campo não é cortada: vai para a pessoa", async () => {
    const plan = await planFill([f({ label: "Summary", kind: "textarea", maxLength: 10 })], resolver({ Summary: { answer: "uma resposta bem mais longa que dez" } }));
    expect(plan.fields[0]?.action).toBe("skip_optional");
    expect(plan.fields[0]?.reason).toContain("limite");
  });

  it("resposta reprovada pelos guardrails não é preenchida", async () => {
    const plan = await planFill(
      [f({ label: "Gender", kind: "text", required: true }), f({ label: "First name", kind: "text", required: true })],
      resolver({ Gender: { answer: "Male" }, "First name": { answer: "Wesley" } }),
      { check: (answers) => (answers["Gender"] ? [{ field: "Gender", detail: "pergunta demográfica só com a resposta escolhida" }] : []) },
    );
    expect(plan.fields[0]).toMatchObject({ action: "skip_human", answer: "", resolver: "guardrail" });
    expect(plan.fields[1]?.action).toBe("fill");
    expect(plan.pending).toEqual(["Gender"]);
  });

  it("rótulos repetidos chegam ao check com sufixo, e só o reprovado é barrado", async () => {
    let seen: string[] = [];
    const plan = await planFill(
      [f({ key: "a", label: "Other", kind: "text" }), f({ key: "b", label: "Other", kind: "text" })],
      resolver({ Other: { answer: "x" } }),
      { check: (answers) => { seen = Object.keys(answers); return [{ field: "Other #2", detail: "no" }]; } },
    );
    expect(seen).toEqual(["Other", "Other #2"]);
    expect(plan.fields.map((p) => p.action)).toEqual(["fill", "skip_optional"]);
  });

  it("erro do resolvedor vira pendência humana, sem derrubar o plano", async () => {
    const plan = await planFill([f({ label: "X", kind: "text", required: true })], async () => { throw new Error("ollama fora do ar"); });
    expect(plan.fields[0]?.reason).toContain("ollama fora do ar");
    expect(plan.status).toBe("REVIEW");
  });
});

describe("site e modo", () => {
  it("reconhece o ATS pelo endereço e monta o endereço do formulário", () => {
    expect(atsFormSiteFromUrl("https://job-boards.greenhouse.io/stripe/jobs/123")).toBe("greenhouse");
    expect(atsFormSiteFromUrl("https://jobs.lever.co/acme/abc-123")).toBe("lever");
    expect(atsFormSiteFromUrl("https://jobs.ashbyhq.com/acme/uuid")).toBe("ashby");
    expect(atsFormSiteFromUrl("https://evil.com/?u=jobs.lever.co")).toBeNull();
    expect(atsFormSiteFromUrl("https://notlever.co/x")).toBeNull();
    expect(atsFormSiteFromUrl("não é url")).toBeNull();
    expect(formUrl("lever", "https://jobs.lever.co/acme/abc-123/")).toBe("https://jobs.lever.co/acme/abc-123/apply");
    expect(formUrl("lever", "https://jobs.lever.co/acme/abc-123/apply")).toBe("https://jobs.lever.co/acme/abc-123/apply");
    expect(formUrl("ashby", "https://jobs.ashbyhq.com/acme/uuid?utm=1")).toBe("https://jobs.ashbyhq.com/acme/uuid/application");
    expect(formUrl("greenhouse", "https://job-boards.greenhouse.io/stripe/jobs/123#app")).toBe("https://job-boards.greenhouse.io/stripe/jobs/123");
  });

  it("fase 1: qualquer modo pedido vira DRY_RUN", () => {
    expect(effectiveFormMode("greenhouse", "AUTO")).toBe("DRY_RUN");
    expect(effectiveFormMode("lever", "ASSISTED")).toBe("DRY_RUN");
    expect(effectiveFormMode("ashby")).toBe("DRY_RUN");
  });

  it("o script de extração é JavaScript válido (roda dentro da página)", () => {
    expect(() => new Function(`return ${EXTRACT_SCRIPT}`)).not.toThrow();
    expect(EXTRACT_SCRIPT).not.toContain("__name");
  });
});
