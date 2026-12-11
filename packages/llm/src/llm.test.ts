import { describe, expect, it } from "vitest";
import { openDb, makeRepos } from "@career/db";
import { AnswerEngine, questionKey } from "./answerEngine.js";
import { guardGeneratedText } from "./guard.js";

describe("guardGeneratedText", () => {
  it("aprova texto fiel ao perfil", () => {
    const r = guardGeneratedText("I have 14 years of experience leading cloud migration programs with Databricks and Datadog.");
    expect(r.ok).toBe(true);
  });
  it("reprova anos inflados e ferramentas fora do perfil", () => {
    const r = guardGeneratedText("With 20 years of experience in Rust and Snowflake, I am AWS certified.");
    expect(r.ok).toBe(false);
    expect(r.issues.join(" ")).toMatch(/20 anos/);
    expect(r.issues.join(" ")).toMatch(/rust/);
    expect(r.issues.join(" ")).toMatch(/aws certified/);
  });
  it("aprova o que está no CV: Kubernetes, Terraform e PSM III", () => {
    const r = guardGeneratedText("I ran the AWS migration hands-on with Kubernetes and Terraform, and I hold the PSM III certification.");
    expect(r.ok).toBe(true);
  });
  it("reprova certificação que não está no perfil", () => {
    expect(guardGeneratedText("I am certified in Kubernetes administration.").ok).toBe(false);
  });
  it("reprova placeholder", () => {
    expect(guardGeneratedText("Dear [Company], ...").ok).toBe(false);
  });
});

describe("AnswerEngine (sem IA)", () => {
  const repos = makeRepos(openDb(":memory:"));
  const engine = new AnswerEngine(repos, { allowLlm: false });
  const ctx = { title: "TPM", company: "Stripe", language: "en" as const };

  it("responde pelo perfil", async () => {
    const r = await engine.resolve({ label: "How many years of experience do you have?" }, ctx);
    expect(r.resolver).toBe("profile");
    expect(r.answer).toBe("14");
    expect(r.needsReview).toBe(false);
  });

  it("marca salário como sensível", async () => {
    const r = await engine.resolve({ label: "Salary expectation" }, ctx);
    expect(r.needsReview).toBe(true);
  });

  it("ajusta resposta às opções", async () => {
    const r = await engine.resolve({ label: "Are you willing to relocate?", type: "radio", options: ["Yes", "No"] }, ctx);
    expect(r.answer).toBe("No");
  });

  it("usa o banco de respostas depois de aprovar", async () => {
    const q = "Why do you want to work here?";
    const first = await engine.resolve({ label: q, type: "textarea" }, ctx);
    expect(first.resolver).toBe("human");
    engine.approveHuman(q, "Because of the payments mission.", "en", "Stripe");
    const second = await engine.resolve({ label: q, type: "textarea" }, ctx);
    expect(second.resolver).toBe("bank");
    expect(second.needsReview).toBe(false);
  });

  it("pergunta específica da vaga não vale para outra empresa; pergunta geral vale", async () => {
    const q = "Why do you want to work here?";
    const adyen = { title: "TPM", company: "Adyen", language: "en" as const };
    const other = await engine.resolve({ label: q, type: "textarea" }, adyen);
    expect(other.resolver).toBe("human"); // a resposta aprovada para a Stripe não vaza para a Adyen

    const general = "Do you have experience with Scrum?";
    engine.approveHuman(general, "Yes, 10+ years leading Scrum teams.", "en");
    const reused = await engine.resolve({ label: general, type: "textarea" }, adyen);
    expect(reused.resolver).toBe("bank");
    expect(reused.needsReview).toBe(false);
  });

  it("questionKey: geral é igual entre empresas, específica muda por empresa", () => {
    expect(questionKey("do you use scrum", "A")).toBe(questionKey("do you use scrum", "B"));
    expect(questionKey("why do you want to work here", "A")).not.toBe(questionKey("why do you want to work here", "B"));
    expect(questionKey("cover letter", "Stripe")).toBe(questionKey("cover letter", " STRIPE "));
  });
});
