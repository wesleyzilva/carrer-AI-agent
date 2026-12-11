/**
 * Fontes de descoberta de vagas por API pública (docs/DISCOVERY.md). Nada de scraping:
 * cada fonte é usada dentro dos termos dela, com o link da vaga apontando para a fonte.
 */
export type DiscoverySourceId =
  | "himalayas"
  | "remotive"
  | "remoteok"
  | "greenhouse"
  | "lever"
  | "ashby"
  | "smartrecruiters"
  | "workable"
  | "bamboohr"
  | "workday";
export type AtsKind = "greenhouse" | "lever" | "ashby" | "smartrecruiters" | "workable" | "bamboohr" | "workday";

/**
 * ATS cuja lista de vagas é uma API documentada pelo próprio fornecedor. Entram no grupo `ats` da CLI.
 * BambooHR e Workday não têm API pública documentada (são os endpoints das próprias páginas de carreira):
 * só rodam quando pedidos por nome (`--source workday,bamboohr`).
 */
export const DOCUMENTED_ATS: readonly AtsKind[] = ["greenhouse", "lever", "ashby", "smartrecruiters", "workable"];

export interface DiscoverySource {
  id: DiscoverySourceId;
  label: string;
  /** Teto de requisições por dia, somando todas as execuções (termos de uso da fonte). */
  maxRequestsPerDay: number;
  /** Como a fonte é creditada; o link da vaga sempre aponta para ela. */
  attribution: string;
  terms: string;
}

export const DISCOVERY_SOURCES: Record<DiscoverySourceId, DiscoverySource> = {
  himalayas: {
    id: "himalayas",
    label: "Himalayas",
    maxRequestsPerDay: 30,
    attribution: "via Himalayas (candidatura pelo link do Himalayas)",
    terms: "https://himalayas.app/docs/remote-jobs-api",
  },
  remotive: {
    id: "remotive",
    label: "Remotive",
    maxRequestsPerDay: 4,
    attribution: "via Remotive (vagas publicadas com 24 h de atraso)",
    terms: "https://github.com/remotive-com/remote-jobs-api",
  },
  remoteok: {
    id: "remoteok",
    label: "Remote OK",
    maxRequestsPerDay: 2,
    attribution: "via Remote OK",
    terms: "https://remoteok.com/api",
  },
  greenhouse: {
    id: "greenhouse",
    label: "Carreiras (Greenhouse)",
    maxRequestsPerDay: 100,
    attribution: "site de carreiras da empresa (Greenhouse)",
    terms: "https://developers.greenhouse.io/job-board.html",
  },
  lever: {
    id: "lever",
    label: "Carreiras (Lever)",
    maxRequestsPerDay: 100,
    attribution: "site de carreiras da empresa (Lever)",
    terms: "https://github.com/lever/postings-api",
  },
  ashby: {
    id: "ashby",
    label: "Carreiras (Ashby)",
    maxRequestsPerDay: 100,
    attribution: "site de carreiras da empresa (Ashby)",
    terms: "https://developers.ashbyhq.com/docs/public-job-posting-api",
  },
  smartrecruiters: {
    id: "smartrecruiters",
    label: "Carreiras (SmartRecruiters)",
    maxRequestsPerDay: 100,
    attribution: "site de carreiras da empresa (SmartRecruiters)",
    terms: "https://developers.smartrecruiters.com/docs/posting-api",
  },
  workable: {
    id: "workable",
    label: "Carreiras (Workable)",
    maxRequestsPerDay: 100,
    attribution: "site de carreiras da empresa (Workable)",
    terms: "https://workable.readme.io/",
  },
  bamboohr: {
    id: "bamboohr",
    label: "Carreiras (BambooHR)",
    maxRequestsPerDay: 50,
    attribution: "site de carreiras da empresa (BambooHR)",
    terms: "sem API pública documentada: confira os termos antes de usar",
  },
  workday: {
    id: "workday",
    label: "Carreiras (Workday)",
    maxRequestsPerDay: 50,
    attribution: "site de carreiras da empresa (Workday)",
    terms: "sem API pública documentada: confira os termos antes de usar",
  },
};

/** Buscas por palavra-chave (Himalayas). As outras fontes trazem tudo, e o filtro de cargo decide. */
export const DISCOVERY_QUERIES: readonly string[] = [
  "applied ai engineer",
  "ai engineer",
  "technical program manager",
  "program manager",
  "delivery manager",
  "engineering manager",
  "technical product owner",
  "data platform",
  "observability",
  "agile coach",
];

export interface AtsBoard {
  company: string;
  ats: AtsKind;
  /**
   * Nome do board: boards.greenhouse.io/<token>, jobs.lever.co/<token>, jobs.ashbyhq.com/<token>,
   * jobs.smartrecruiters.com/<token>, apply.workable.com/<token>, <token>.bamboohr.com.
   * Workday: o tenant (<token>.wd<N>.myworkdayjobs.com).
   */
  token: string;
  /** Só Workday: número do data center (wd5 → 5) e nome do site de carreiras. */
  workday?: { dc: number; site: string; searchText?: string };
}

/**
 * Carreiras das empresas prioritárias (CLAUDE.md) com board público verificado em 02/12/2026.
 * Para acrescentar uma empresa, adicione o board e confira com `pnpm career boards`.
 */
export const ATS_BOARDS: AtsBoard[] = [
  { company: "Stripe", ats: "greenhouse", token: "stripe" },
  { company: "Adyen", ats: "greenhouse", token: "adyen" },
  { company: "Databricks", ats: "greenhouse", token: "databricks" },
  { company: "Datadog", ats: "greenhouse", token: "datadog" },
  { company: "Grafana Labs", ats: "greenhouse", token: "grafanalabs" },
  { company: "Cloudflare", ats: "greenhouse", token: "cloudflare" },
  { company: "Wiz", ats: "greenhouse", token: "wizinc" },
  // Workday (só com --source workday): conferido ao vivo em 11/12/2026. A listagem traz só as 20 mais novas, então filtra por texto.
  { company: "Salesforce", ats: "workday", token: "salesforce", workday: { dc: 12, site: "External_Career_Site", searchText: "program manager" } },
  // Redes de talento LATAM que publicam no Ashby (conferir com `pnpm career boards`).
  { company: "The Global Talent Co.", ats: "ashby", token: "the-global-talent-co" },
  { company: "Pragmatike", ats: "ashby", token: "pragmatike" },
];

export const DISCOVERY_USER_AGENT = "career-ai-agent/0.1 (+https://github.com/wesleyzilva/carrer-AI-agent)";
