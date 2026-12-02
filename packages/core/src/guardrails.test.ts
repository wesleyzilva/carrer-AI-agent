import { describe, expect, it } from "vitest";
import { GUARD_HOURS, loadPrivatePolicy, type PrivatePolicy } from "@career/config";
import {
  canSubmit,
  checkAnswers,
  checkJob,
  compensationRates,
  engagementType,
  outgoingProblems,
  parsePayPerHour,
  publicDecision,
  type GuardJob,
} from "./guardrails.js";

// Valores fictícios de propósito: os pisos reais ficam só no .env, nunca no repositório.
const POLICY: PrivatePolicy = loadPrivatePolicy({
  GUARD_CONTRACTOR_FLOOR_USD_H: "50",
  GUARD_ASK_USD_H: "60",
  GUARD_EMPLOYEE_FLOOR_BRL_MONTH: "20000",
  GUARD_USD_BRL: "5",
  GUARD_BLOCKED_COMPANIES: "Acme Current Employer",
  GUARD_INTERNAL_TERMS: "project bluebird",
  GUARD_WORK_AUTHORIZATION: JSON.stringify({ "authori[sz]ed to work": "yes, in brazil" }),
});
const EMPTY = loadPrivatePolicy({});
const TODAY = "2026-12-02";

const job = (fields: Partial<GuardJob> = {}): GuardJob => ({
  title: "Applied AI Engineer",
  company: "Example Co",
  url: "https://jobs.example.com/1",
  location: "Remote (LATAM)",
  description: "Build agents on Databricks. Independent contractor role.",
  ...fields,
});
const check = (fields: Partial<GuardJob> = {}, history: Parameters<typeof checkJob>[2] = []) => checkJob(job(fields), POLICY, history, TODAY);

describe("salário em USD/hora", () => {
  const cases: Array<[string, number, number]> = [
    ["Pay: $40-$50/hr", 40, 50],
    ["Salary $120k - $150k per year", 120000 / 2080, 150000 / 2080],
    ["Compensation: USD 6,000/month", 6000 / GUARD_HOURS.perMonth, 6000 / GUARD_HOURS.perMonth],
    ["Salário R$ 25.000/mês, CLT", 25000 / GUARD_HOURS.perMonth / 5, 25000 / GUARD_HOURS.perMonth / 5],
    ["Rate: 37,50 USD por hora", 37.5, 37.5],
    ["$85,000 a year", 85000 / 2080, 85000 / 2080],
    ["Salary 120-150k USD", 120000 / 2080, 150000 / 2080],
  ];
  it.each(cases)("%s", (text, low, high) => {
    const pay = parsePayPerHour(text, POLICY);
    expect(pay).not.toBeNull();
    expect(pay?.lowUsdH).toBeCloseTo(low, 1);
    expect(pay?.highUsdH).toBeCloseTo(high, 1);
  });

  it("rodada de investimento e vaga sem salário não são salário", () => {
    expect(parsePayPerHour("We raised $50M from top investors", POLICY)).toBeNull();
    expect(parsePayPerHour("Build data pipelines with Spark", POLICY)).toBeNull();
    expect(parsePayPerHour("Our database holds $300 of test data", POLICY)).toBeNull();
  });

  it("reais sem câmbio não são convertidos", () => {
    expect(parsePayPerHour("R$ 25.000 por mês", { ...POLICY, usdBrl: null })?.converted).toBe(false);
  });
});

describe("tipo de contratação", () => {
  it("separa contrato, emprego e desconhecido", () => {
    expect(engagementType("Independent contractor (B2B)")).toBe("contractor");
    expect(engagementType("Regime CLT com benefícios")).toBe("employee");
    expect(engagementType("Full-time employee via Employer of Record")).toBe("employee");
    expect(engagementType("Remote role")).toBe("unknown");
    expect(engagementType("", "Contract")).toBe("contractor");
    expect(engagementType("W-2 or 1099")).toBe("contractor");
    expect(engagementType("Senior TPM (Contract)")).toBe("contractor");
  });
});

describe("vagas", () => {
  it("contrato abaixo do piso é bloqueado", () => {
    const d = check({ description: "Contractor role, $40-$45/hr, remote LATAM" });
    expect(d.status).toBe("block");
    expect(d.reasons).toContain("pay_below_floor");
  });

  it("vaga sem tipo usa o piso de contrato", () => {
    const d = check({ description: "Remote LATAM, $45/hour" });
    expect(d.engagement).toBe("unknown");
    expect(d.reasons).toContain("pay_below_floor");
  });

  it("emprego compara salário-base com salário-base", () => {
    // Piso fictício de 20.000/mês a 5,0: CLT de 25.000 passa, de 18.000 não.
    const passes = check({ location: "Brasil, remoto", description: "Regime CLT, R$ 25.000/mês" });
    expect(passes.engagement).toBe("employee");
    expect(passes.reasons).not.toContain("pay_below_floor");
    expect(check({ location: "Brasil, remoto", description: "Regime CLT, R$ 18.000/mês" }).reasons).toContain("pay_below_floor");
  });

  it("faixa que cruza o piso vai para revisão", () => {
    const d = check({ description: "Contractor, $45-$55/hr, LATAM" });
    expect(d.status).toBe("review");
    expect(d.reasons).toContain("pay_range_crosses_floor");
  });

  it("vaga limpa fica ok e leva a pretensão", () => {
    const d = check({ description: "Contractor, $55-$70/hr, remote from Latin America" });
    expect(d.status).toBe("ok");
    expect(d.salaryAnswer).toBe("USD 60/hour (about USD 124,800/year)");
    expect(check({ description: "Contractor, $70-$80/hr, remote from Latin America" }).salaryAnswer).toBe("USD 75/hour (about USD 156,000/year)");
    expect(check().salaryAnswer).toBe("USD 60/hour (about USD 124,800/year)");
  });

  it("regras de local e exigências", () => {
    expect(check({ location: "Remote - US only" }).reasons).toContain("location_restricted");
    expect(check({ location: "Remote", description: "Must be authorized to work in the United States" }).reasons).toContain("location_restricted");
    expect(check({ description: "Active security clearance required" }).reasons).toContain("requirement_blocked");
    expect(check({ description: "Relocation required to Lisbon" }).reasons).toContain("requirement_blocked");
    expect(check({ location: "Remote, US only or LATAM" }).reasons).toContain("location_mixed");
    expect(check({ location: "Remote", description: "Contractor role" }).reasons).toContain("location_unclear");
    expect(check({ location: "Hybrid, LATAM" }).reasons).toContain("location_needs_review");
    expect(check({ company: "Americas Bank", location: "Remote - US only" }).reasons).not.toContain("location_mixed");
  });

  it("golpe, empresa bloqueada e cargo fora do alvo", () => {
    expect(check({ description: "Pay a training fee before you start. LATAM" }).reasons).toContain("scam_signal");
    expect(check({ description: "Interviews only via Telegram. Worldwide" }).reasons).toContain("scam_signal");
    expect(check({ company: "ACME Current Employer Brasil" }).reasons).toContain("blocked_company");
    expect(check({ title: "Junior Data Analyst" }).reasons).toContain("off_target_role");
    expect(check({ title: "Estágio em Dados" }).reasons).toContain("off_target_role");
  });

  it("histórico: já candidatado, limite por empresa e limite diário", () => {
    expect(check({ url: "https://jobs.example.com/2" }, [{ company: "Example Co", title: "Applied AI Engineer", appliedAt: "2026-11-20" }]).reasons).toContain("already_applied");
    const two = [
      { company: "Example Co", title: "Data Lead", appliedAt: "2026-11-25" },
      { company: "Example Co", title: "TPM", appliedAt: "2026-11-28" },
    ];
    expect(check({ url: "https://jobs.example.com/2" }, two).reasons).toContain("company_cap");
    const today = Array.from({ length: 10 }, (_, n) => ({ company: `C${n}`, title: "x", appliedAt: TODAY }));
    const capped = check({}, today);
    expect(capped.reasons).toContain("daily_cap");
    expect(capped.status).toBe("review");
  });

  it("sem pisos no .env nada é liberado", () => {
    const d = checkJob(job(), EMPTY, [], TODAY);
    expect(d.status).toBe("review");
    expect(d.reasons).toContain("no_private_policy");
    expect(d.salaryAnswer).toBeNull();
  });

  it("a decisão pública não leva piso nem pretensão", () => {
    const d = check({ description: "Contractor, $55-$70/hr, LATAM" });
    const pub = JSON.stringify(publicDecision(d));
    expect(pub).not.toContain("salaryAnswer");
    expect(pub).not.toContain("60/hour");
    expect(pub).toContain("~USD 55-70/h");
  });

  it("AUTO nunca em LinkedIn, Indeed e Glassdoor, nem fora do modo AUTO", () => {
    const d = check();
    expect(canSubmit(d, "gupy", "AUTO")).toBe(true);
    expect(canSubmit(d, "gupy", "ASSISTED")).toBe(false);
    expect(canSubmit(d, "linkedin", "AUTO")).toBe(false);
    expect(canSubmit(d, "indeed", "AUTO")).toBe(false);
    expect(canSubmit(check({ location: "US only" }), "gupy", "AUTO")).toBe(false);
  });
});

describe("respostas antes do Enviar", () => {
  const rules = (answers: Record<string, string>, opts: Parameters<typeof checkAnswers>[2] = {}) =>
    new Set(checkAnswers(answers, POLICY, opts).map((v) => v.rule));

  it("respostas fiéis passam", () => {
    const answers = {
      "Expected hourly rate (USD)": "60",
      "English proficiency": "Full professional",
      "Years of experience": "14",
      Gender: "Prefer not to say",
      "Are you authorized to work in your country of residence?": "Yes, in Brazil",
      "Why this role?": "I build agents on Databricks for payments data.",
      Phone: "+55 16 99999-0000",
    };
    expect(checkAnswers(answers, POLICY, { engagement: "contractor" })).toEqual([]);
  });

  it("salário abaixo do piso ou menção ao piso nunca sai", () => {
    expect(rules({ "Expected hourly rate (USD)": "45" }, { engagement: "contractor" })).toContain("salary_below_floor");
    expect(rules({ "Desired salary (annual)": "USD 90,000" }, { engagement: "contractor" })).toContain("salary_below_floor");
    expect(rules({ "Anything else?": "My break-even is close to my ask" })).toContain("floor_disclosed");
  });

  it("exageros e dados privados são barrados", () => {
    expect(rules({ "English level": "Native / C2" })).toContain("english_overclaim");
    expect(rules({ "Years of experience": "20" })).toContain("years_overclaim");
    expect(rules({ "Race / ethnicity": "Hispanic" })).toContain("eeo");
    expect(rules({ "I certify that the information above is true": "Yes" })).toContain("human_only");
    expect(rules({ "Will you require visa sponsorship?": "No" })).toContain("human_only");
    expect(rules({ "Cover letter": "My CPF is 123.456.789-09" })).toContain("private_data");
    expect(rules({ CPF: "123.456.789-09" })).not.toContain("private_data");
    expect(rules({ "Cover letter": "I led Project Bluebird metrics" })).toContain("internal_term");
    expect(rules({ "Why you?": "Years of Flink streaming" }, { missingSkills: ["Flink"] })).toContain("claim_not_in_cv");
  });

  it("texto que sai para resumo ou mensagem", () => {
    expect(outgoingProblems("Top 10 vagas de hoje", POLICY)).toEqual([]);
    expect(outgoingProblems("piso: 50", POLICY)).toContain("floor_disclosed");
    expect(outgoingProblems("Project Bluebird", POLICY)).toContain("internal_term");
  });
});

describe("valores por hora a partir do extrato", () => {
  it("base, pacote e breakeven", () => {
    const rates = compensationRates({ baseBrlYear: 104000, packageBrlYear: 208000, usdBrl: 5 });
    expect(rates.baseUsdH).toBeCloseTo(10);
    expect(rates.packageUsdH).toBeCloseTo(20);
    expect(rates.breakEvenUsdH).toBeCloseTo(208000 / 1832 / 0.825 / 5);
  });
});
