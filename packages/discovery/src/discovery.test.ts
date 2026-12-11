import { afterEach, describe, expect, it, vi } from "vitest";
import { loadPrivatePolicy, type AtsBoard } from "@career/config";
import { checkJob } from "@career/core";
import {
  discover,
  htmlToText,
  isTargetRole,
  normalizeAshby,
  normalizeBambooHr,
  normalizeGreenhouse,
  normalizeHimalayas,
  normalizeLever,
  normalizeRemoteOk,
  normalizeRemotive,
  normalizeSmartRecruiters,
  normalizeWorkable,
  normalizeWorkday,
  atsBody,
  atsUrl,
  checkBoards,
  makeFetchJson,
  parseWorkdayPostedOn,
  describeShape,
  planRequests,
} from "./index.js";

// Formatos conferidos nas APIs públicas em 02/12/2026; valores fictícios.
const HIMALAYAS = {
  offset: 0,
  limit: 20,
  totalCount: 2,
  jobs: [
    {
      title: "Senior Manager, Technical Program Management",
      companyName: "GitLab",
      employmentType: "Full Time",
      minSalary: null,
      maxSalary: null,
      salaryPeriod: "annual",
      currency: null,
      locationRestrictions: [],
      description: "<p>Lead programs &amp; squads</p>",
      pubDate: 1790826327,
      applicationLink: "https://himalayas.app/companies/gitlab-com/jobs/tpm",
    },
    {
      title: "Applied AI Engineer",
      companyName: "Acme",
      employmentType: "Contractor",
      minSalary: 60,
      maxSalary: 80,
      salaryPeriod: "hourly",
      currency: "USD",
      locationRestrictions: ["United States"],
      description: "<p>Agents and RAG</p>",
      pubDate: 1790826327,
      applicationLink: "https://himalayas.app/companies/acme/jobs/ai",
    },
  ],
};
const REMOTIVE = {
  "0-legal-notice": "Remotive API Legal Notice",
  "job-count": 2,
  jobs: [
    {
      id: 1,
      url: "https://remotive.com/remote-jobs/project-management/tpm-1",
      title: "Technical Program Manager",
      company_name: "Remote Co",
      job_type: "contract",
      publication_date: "2026-12-01T10:00:00",
      candidate_required_location: "Latin America",
      salary: "$40 - $55/hour",
      description: "<p>Run PI Planning</p>",
    },
    { id: 2, url: "https://remotive.com/remote-jobs/software-dev/be-2", title: "Backend Developer", company_name: "Remote Co", candidate_required_location: "USA" },
  ],
};
const REMOTEOK = [
  { legal: "API Terms of Service: Please link back to the URL on Remote OK and mention Remote OK as a source." },
  {
    id: "1138380",
    position: "Engineering Manager",
    company: "TRM Labs",
    location: "US Only",
    url: "https://remoteOK.com/remote-jobs/remote-engineering-manager-1138380",
    salary_min: 0,
    salary_max: 0,
    description: "<p>Lead the platform team</p>",
    date: "2026-12-01T03:20:47+00:00",
  },
];
const STRIPE: AtsBoard = { company: "Stripe", ats: "greenhouse", token: "stripe" };
const GREENHOUSE = {
  jobs: [
    {
      title: "Technical Program Manager, Payments",
      company_name: "Stripe",
      absolute_url: "https://stripe.com/jobs/search?gh_jid=1",
      location: { name: "Remote in Brazil" },
      content: "&lt;p&gt;The annual salary range is $150,000 - $180,000 &amp;amp; equity.&lt;/p&gt;",
      first_published: "2026-11-01T10:00:00-04:00",
      metadata: null,
    },
  ],
  meta: { total: 1 },
};
const LEVER_BOARD: AtsBoard = { company: "Acme", ats: "lever", token: "acme" };
const LEVER = [
  {
    text: "AI Program Manager",
    hostedUrl: "https://jobs.lever.co/acme/1",
    country: "US",
    workplaceType: "onsite",
    categories: { commitment: "Full-time", location: "New York, NY", allLocations: ["New York, NY"] },
    descriptionPlain: "Lead AI programs.",
    lists: [{ text: "What you'll do", content: "<li>Ship agents</li>" }],
    createdAt: 1786469891368,
  },
];
const ASHBY_BOARD: AtsBoard = { company: "Acme", ats: "ashby", token: "acme" };
const ASHBY = {
  apiVersion: "1",
  jobs: [
    {
      title: "Engineering Manager, Data Platform",
      location: "São Paulo",
      isListed: true,
      isRemote: true,
      workplaceType: "Remote",
      employmentType: "Contract",
      address: { postalAddress: { addressCountry: "Brazil" } },
      jobUrl: "https://jobs.ashbyhq.com/acme/1",
      descriptionPlain: "Lead the data platform.",
      publishedAt: "2026-11-20T00:00:00Z",
      compensation: { summaryComponents: [{ compensationType: "Salary", interval: "1 HOUR", currencyCode: "USD", minValue: 45, maxValue: 60 }] },
    },
    { title: "Hidden role", isListed: false, jobUrl: "https://jobs.ashbyhq.com/acme/2" },
  ],
};

describe("normalizadores", () => {
  it("Himalayas: link do Himalayas, mundo inteiro ou restrição de país, salário por hora", () => {
    const [worldwide, usOnly] = normalizeHimalayas(HIMALAYAS);
    expect(worldwide?.url).toBe("https://himalayas.app/companies/gitlab-com/jobs/tpm");
    expect(worldwide?.location).toBe("Worldwide");
    expect(worldwide?.eligibleFromBrazil).toBe(true);
    expect(worldwide?.description).toContain("Lead programs & squads");
    expect(usOnly?.eligibleFromBrazil).toBe(false);
    expect(usOnly?.salaryText).toBe("USD 60-80 per hour");
    expect(usOnly?.description).toContain("Employment type: Contractor");
  });

  it("Remotive: região, tipo e salário como a fonte informa", () => {
    const [tpm, backend] = normalizeRemotive(REMOTIVE);
    expect(tpm?.eligibleFromBrazil).toBe(true);
    expect(tpm?.employmentType).toBe("contract");
    expect(tpm?.salaryText).toBe("$40 - $55/hour");
    expect(backend?.eligibleFromBrazil).toBe(false);
  });

  it("Remote OK: pula o aviso legal e mantém o link do Remote OK", () => {
    const jobs = normalizeRemoteOk(REMOTEOK);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.url).toContain("remoteOK.com");
    expect(jobs[0]?.salaryText).toBeUndefined();
  });

  it("Greenhouse: decodifica o HTML escapado", () => {
    const [job] = normalizeGreenhouse(GREENHOUSE, STRIPE);
    expect(job?.company).toBe("Stripe");
    expect(job?.location).toBe("Remote in Brazil");
    expect(job?.description).toContain("$150,000 - $180,000 & equity.");
    expect(htmlToText("&lt;li&gt;One&lt;/li&gt;&lt;li&gt;Two&lt;/li&gt;")).toBe("- One\n- Two");
  });

  it("Lever: presencial fora do Brasil não serve", () => {
    const [job] = normalizeLever(LEVER, LEVER_BOARD);
    expect(job?.eligibleFromBrazil).toBe(false);
    expect(job?.description).toContain("Ship agents");
    expect(job?.employmentType).toBe("Full-time");
  });

  it("Ashby: pula vaga não listada, lê país, tipo e salário", () => {
    const jobs = normalizeAshby(ASHBY, ASHBY_BOARD);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.eligibleFromBrazil).toBe(true);
    expect(jobs[0]?.salaryText).toBe("USD 45-60 per hour");
    expect(jobs[0]?.description).toContain("Employment type: Contract");
  });
});

describe("cargo-alvo", () => {
  it("IA aplicada, programas e liderança passam; desenvolvimento IC não", () => {
    expect(isTargetRole("Applied AI Engineer")).toBe(true);
    expect(isTargetRole("Senior Technical Program Manager")).toBe(true);
    expect(isTargetRole("AI Product Manager")).toBe(true);
    expect(isTargetRole("Backend Developer")).toBe(false);
    expect(isTargetRole("Compliance Engineer")).toBe(false);
  });
});

describe("discover", () => {
  const responses: Record<string, unknown> = {
    "https://remotive.com/api/remote-jobs": REMOTIVE,
    "https://remoteok.com/api": REMOTEOK,
    "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": GREENHOUSE,
  };
  const fetchJson = async (url: string) => {
    if (url.startsWith("https://himalayas.app/")) return HIMALAYAS;
    if (url in responses) return responses[url];
    throw new Error("HTTP 404");
  };

  it("planeja uma requisição por busca, por fonte e por board", () => {
    const plan = planRequests(["himalayas", "remotive", "greenhouse"], ["ai engineer", "program manager"], [STRIPE, LEVER_BOARD]);
    expect(plan.map((p) => p.source)).toEqual(["himalayas", "himalayas", "remotive", "greenhouse"]);
  });

  it("respeita o teto diário, guarda erros sem parar e não repete vaga", async () => {
    const missing: AtsBoard = { company: "Missing", ats: "greenhouse", token: "missing" };
    const results = await discover({
      sources: ["himalayas", "remotive", "remoteok", "greenhouse"],
      queries: ["program manager", "ai engineer"],
      boards: [STRIPE, missing],
      fetchJson,
      requestsToday: { remotive: 4 },
      delayMs: 0,
    });
    const by = Object.fromEntries(results.map((r) => [r.source, r]));
    expect(by.remotive?.requests).toBe(0);
    expect(by.remotive?.skippedByLimit).toBe(1);
    expect(by.himalayas?.requests).toBe(2);
    expect(by.himalayas?.jobs).toHaveLength(2); // as duas buscas trazem as mesmas vagas: entram uma vez
    expect(by.greenhouse?.jobs).toHaveLength(1);
    expect(by.greenhouse?.errors).toEqual(["Missing: HTTP 404"]);
    expect(by.remoteok?.jobs).toHaveLength(1);
  });

  it("as vagas descobertas passam pelos guardrails", () => {
    const policy = loadPrivatePolicy({ GUARD_CONTRACTOR_FLOOR_USD_H: "50", GUARD_ASK_USD_H: "60", GUARD_USD_BRL: "5" });
    const [, usOnly] = normalizeHimalayas(HIMALAYAS);
    const [remoteOk] = normalizeRemoteOk(REMOTEOK);
    const [ashby] = normalizeAshby(ASHBY, ASHBY_BOARD);
    expect(usOnly?.eligibleFromBrazil).toBe(false);
    expect(checkJob(remoteOk!, policy, [], "2026-12-02").reasons).toContain("location_restricted");
    // Contrato de 45-60/h cruza o piso fictício de 50: revisão, não bloqueio.
    expect(checkJob(ashby!, policy, [], "2026-12-02").reasons).toContain("pay_range_crosses_floor");
  });
});


// Formatos montados da documentação de cada fornecedor (NÃO conferidos ao vivo); valores fictícios.
describe("ATS adicionais", () => {
  it("SmartRecruiters: monta o link público e lê local, remoto e tipo", () => {
    const board: AtsBoard = { company: "Acme", ats: "smartrecruiters", token: "Acme1" };
    const jobs = normalizeSmartRecruiters(
      { content: [{ id: "7440001", name: "Technical Program Manager", releasedDate: "2026-12-01T10:00:00Z", company: { name: "Acme" }, typeOfEmployment: { label: "Full-time" }, location: { city: "Sao Paulo", country: "br", remote: true } }, { id: "2" }] },
      board,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ url: "https://jobs.smartrecruiters.com/Acme1/7440001", employmentType: "Full-time", workModelHint: "remote", eligibleFromBrazil: true, source: "smartrecruiters" });
    expect(atsUrl(board)).toBe("https://api.smartrecruiters.com/v1/companies/Acme1/postings?limit=100");
  });

  it("Workable: usa url ou shortlink e marca remoto", () => {
    const board: AtsBoard = { company: "Acme", ats: "workable", token: "acme" };
    const jobs = normalizeWorkable(
      { jobs: [{ title: "Engineering Manager", shortlink: "https://apply.workable.com/j/ABC", employment_type: "Full-time", telecommuting: true, country: "Brazil", description: "<p>Lead &amp; ship</p>" }, { title: "Sem link" }] },
      board,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ url: "https://apply.workable.com/j/ABC", workModelHint: "remote", eligibleFromBrazil: true });
    expect(jobs[0]?.description).toContain("Employment type: Full-time");
    expect(jobs[0]?.description).toContain("Lead & ship");
  });

  it("BambooHR: monta o link da vaga e descarta item sem id ou título", () => {
    const board: AtsBoard = { company: "Acme", ats: "bamboohr", token: "acme" };
    const jobs = normalizeBambooHr({ result: [{ id: 12, jobOpeningName: "Delivery Manager", employmentStatusLabel: "Full-Time", isRemote: true, location: { city: "Lisbon" } }, { id: 13 }, { jobOpeningName: "Sem id" }] }, board);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ url: "https://acme.bamboohr.com/careers/12", workModelHint: "remote" });
  });

  it("Workday: lista por POST, monta o link e exige dc/site", () => {
    const board: AtsBoard = { company: "Acme", ats: "workday", token: "acme", workday: { dc: 5, site: "External", searchText: "program manager" } };
    expect(atsUrl(board)).toBe("https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/jobs");
    expect(JSON.parse(atsBody(board) ?? "{}")).toEqual({ appliedFacets: {}, limit: 20, offset: 0, searchText: "program manager" });
    const jobs = normalizeWorkday({ jobPostings: [{ title: "Program Manager", externalPath: "/job/Remote/Program-Manager_R1", locationsText: "Remote - Brazil" }, { title: "Sem caminho" }] }, board);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.url).toBe("https://acme.wd5.myworkdayjobs.com/External/job/Remote/Program-Manager_R1");
    expect(jobs[0]?.eligibleFromBrazil).toBe(true);
    expect(() => atsUrl({ company: "X", ats: "workday", token: "x" })).toThrow();
    expect(atsBody({ company: "X", ats: "greenhouse", token: "x" })).toBeUndefined();
  });

  it("discover envia o corpo do POST só ao Workday", async () => {
    const calls: Array<{ url: string; body?: string | undefined }> = [];
    const boards: AtsBoard[] = [
      { company: "Acme", ats: "workday", token: "acme", workday: { dc: 1, site: "Careers" } },
      { company: "Beta", ats: "workable", token: "beta" },
    ];
    await discover({
      sources: ["workday", "workable"],
      queries: [],
      boards,
      delayMs: 0,
      fetchJson: async (url, init) => {
        calls.push({ url, body: init?.body });
        return {};
      },
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.body).toContain('"limit":20');
    expect(calls[1]?.body).toBeUndefined();
  });

  it("registro: grupo ats só tem API documentada; redes de talento não são varridas", async () => {
    const { DOCUMENTED_ATS, SOURCE_REGISTRY, DISCOVERY_SOURCES } = await import("@career/config");
    expect(DOCUMENTED_ATS).not.toContain("workday");
    expect(DOCUMENTED_ATS).not.toContain("bamboohr");
    for (const entry of SOURCE_REGISTRY.filter((e) => e.status === "api" || e.status === "api_unofficial")) {
      if (entry.group === "ats") expect(DISCOVERY_SOURCES[entry.id as keyof typeof DISCOVERY_SOURCES]).toBeDefined();
    }
    expect(SOURCE_REGISTRY.filter((e) => e.group === "network").every((e) => e.status === "network")).toBe(true);
    expect(new Set(SOURCE_REGISTRY.map((e) => e.id)).size).toBe(SOURCE_REGISTRY.length);
  });

  it("boards avisa quando a API responde mas nenhuma vaga e lida", async () => {
    const boards: AtsBoard[] = [
      { company: "Acme", ats: "workable", token: "acme" },
      { company: "Beta", ats: "workable", token: "beta" },
    ];
    const answers: Record<string, unknown> = {
      [atsUrl(boards[0]!)]: { name: "Acme", positions: [{ title: "Program Manager" }] }, // formato diferente do esperado
      [atsUrl(boards[1]!)]: { jobs: [{ title: "Program Manager", url: "https://apply.workable.com/j/1" }] },
    };
    const checks = await checkBoards(boards, async (url) => answers[url], 0);
    expect(checks[0]?.total).toBe(0);
    expect(checks[0]?.note).toContain("chaves: name, positions");
    expect(checks[1]?.total).toBe(1);
    expect(checks[1]?.note).toBeUndefined();
    expect(describeShape([1, 2])).toBe("lista com 2 item(ns)");
    expect(describeShape(null)).toBe("tipo null");
  });

  it("Workday: converte 'Posted N Days Ago' em data e lê remoteType", () => {
    const now = new Date("2026-12-11T12:00:00Z");
    expect(parseWorkdayPostedOn("Posted Today", now)).toBe("2026-12-11");
    expect(parseWorkdayPostedOn("Posted Yesterday", now)).toBe("2026-12-10");
    expect(parseWorkdayPostedOn("Posted 5 Days Ago", now)).toBe("2026-12-06");
    expect(parseWorkdayPostedOn("Posted 30+ Days Ago", now)).toBe("2026-11-11");
    expect(parseWorkdayPostedOn("algo estranho", now)).toBeUndefined();
    const board: AtsBoard = { company: "Acme", ats: "workday", token: "acme", workday: { dc: 5, site: "External" } };
    const jobs = normalizeWorkday({ jobPostings: [{ title: "Program Manager", externalPath: "/job/x_R1", remoteType: "Flex", postedOn: "Posted Today" }] }, board);
    expect(jobs[0]?.workModelHint).toBe("hybrid");
    expect(jobs[0]?.postedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("SmartRecruiters: usa fullLocation quando a API traz", () => {
    const board: AtsBoard = { company: "Acme", ats: "smartrecruiters", token: "acme" };
    const jobs = normalizeSmartRecruiters({ content: [{ id: "1", name: "Engineering Manager", location: { city: "Poland", region: "Remote", country: "pl", remote: true, fullLocation: "Poland, Remote, Poland" } }] }, board);
    expect(jobs[0]?.location).toBe("Poland, Remote, Poland · Remote");
  });
});

describe("makeFetchJson", () => {
  afterEach(() => vi.restoreAllMocks());

  it("tenta de novo em 429 e devolve o JSON quando passa", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("", { status: 429, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    const json = await makeFetchJson({ retryDelaysMs: [0, 0] })("https://example.test/x");
    expect(json).toEqual({ ok: 1 });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("desiste depois das tentativas e não repete erro que não é temporário", async () => {
    const always429 = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 429 }));
    await expect(makeFetchJson({ retryDelaysMs: [0, 0] })("https://example.test/x")).rejects.toThrow("HTTP 429");
    expect(always429).toHaveBeenCalledTimes(3);
    always429.mockReset();
    const notFound = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("", { status: 404 }));
    await expect(makeFetchJson({ retryDelaysMs: [0, 0] })("https://example.test/x")).rejects.toThrow("HTTP 404");
    expect(notFound).toHaveBeenCalledTimes(1);
  });
});
