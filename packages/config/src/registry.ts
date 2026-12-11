/**
 * Registro das fontes de vagas fora do top 3 (LinkedIn, Indeed, Gupy ficam em `sources.ts`).
 * Diz, para cada fonte, como o projeto lida com ela. Regra do projeto (docs/DISCOVERY.md): descoberta só
 * por API pública, sem scraping e sem navegador; candidatura continua com você.
 */
export type RegistryStatus =
  /** API documentada pelo fornecedor: entra no `discover` (grupo `ats`). */
  | "api"
  /** Endpoint das próprias páginas de carreira, sem documentação: só roda se pedido por nome. */
  | "api_unofficial"
  /** Sem API pública: abrir à mão ou por alerta por e-mail. Não é varrido. */
  | "manual"
  /** Rede de talentos: cadastro único, depois só acompanhar o status. Não é varrida. */
  | "network"
  /** Fora do projeto, com o motivo em `note`. */
  | "excluded";

export type RegistryGroup = "ats" | "board" | "careers" | "network";

export interface RegistryEntry {
  id: string;
  label: string;
  group: RegistryGroup;
  status: RegistryStatus;
  url: string;
  /** Id do `ATS_BOARDS`/`DISCOVERY_SOURCES` que a lê, quando status é api ou api_unofficial. */
  discoverySource?: string;
  note?: string;
}

/** Redes de talento seguem o mesmo ritmo do LinkedIn: uma por vez, com pausa aleatória. */
export const NETWORK_LIMITS = { maxPerDay: 5, minGapMinutes: 4, maxGapMinutes: 8, concurrent: 1 } as const;

const ats = (id: string, label: string, url: string, status: RegistryStatus, note?: string): RegistryEntry => ({
  id,
  label,
  group: "ats",
  status,
  url,
  ...(status === "api" || status === "api_unofficial" ? { discoverySource: id } : {}),
  ...(note ? { note } : {}),
});
const careers = (id: string, label: string, url: string, note?: string, status: RegistryStatus = "manual"): RegistryEntry => ({
  id,
  label,
  group: "careers",
  status,
  url,
  ...(note ? { note } : {}),
});
const network = (id: string, label: string, url: string): RegistryEntry => ({ id, label, group: "network", status: "network", url });

export const SOURCE_REGISTRY: readonly RegistryEntry[] = [
  ats("greenhouse", "Greenhouse", "https://boards.greenhouse.io", "api"),
  ats("lever", "Lever", "https://jobs.lever.co", "api"),
  ats("ashby", "Ashby", "https://jobs.ashbyhq.com", "api"),
  ats("smartrecruiters", "SmartRecruiters", "https://jobs.smartrecruiters.com", "api", "Formato da API ainda não conferido ao vivo."),
  ats("workable", "Workable", "https://apply.workable.com", "api", "Formato da API ainda não conferido ao vivo."),
  ats("bamboohr", "BambooHR", "https://www.bamboohr.com/careers", "api_unofficial", "Sem API documentada; use --source bamboohr."),
  ats("workday", "Workday (myworkdayjobs.com)", "https://www.workday.com", "api_unofficial", "Sem API documentada; lista só as 20 mais novas por board; use --source workday."),
  ats("icims", "iCIMS", "https://www.icims.com", "manual", "Sem API pública de vagas."),
  ats("jobvite", "Jobvite", "https://jobs.jobvite.com", "manual", "Sem API pública de vagas."),
  { id: "applyjob", label: "Apply Job AI", group: "board", status: "excluded", url: "https://applyjob.com.br/", note: "Não é fonte de vagas: é um software de busca de emprego (exige login e plano)." },
  { id: "weworkremotely", label: "We Work Remotely", group: "board", status: "excluded", url: "https://weworkremotely.com/", note: "Os termos da API proíbem guardar os dados (docs/DISCOVERY.md)." },
  { id: "braintrust", label: "Braintrust", group: "board", status: "manual", url: "https://www.usebraintrust.com/jobs", note: "Sem API pública de vagas." },
  careers("global-talent-co", "The Global Talent Co.", "https://jobs.ashbyhq.com/the-global-talent-co", "Lido pelo Ashby (ATS_BOARDS).", "api"),
  careers("pragmatike", "Pragmatike", "https://jobs.ashbyhq.com/pragmatike", "Lido pelo Ashby (ATS_BOARDS).", "api"),
  careers("proxify", "Proxify", "https://career.proxify.io/"),
  careers("tecla", "TECLA", "https://app.tecla.io/jobs"),
  careers("fullstack-labs", "Full Stack Labs", "https://talent.fullstack.com/jobs"),
  careers("howdy", "Howdy", "https://www.howdylatam.com/careers"),
  careers("jobsity", "Jobsity", "https://careers.jobsity.com/"),
  careers("beon", "BEON Tech", "https://beon.tech/remote-jobs"),
  careers("zipdev", "ZipDev", "https://www.zipdev.com/careers/#positions"),
  careers("x-team", "X-Team", "https://jobs.x-team.com/"),
  careers("clouddevs", "CloudDevs", "https://clouddevs.com/jobs/"),
  careers("devpro", "Dev Pro", "https://career.dev.pro/vacancies/"),
  careers("agileengine", "AgileEngine", "https://join.agileengine.com/open-positions/"),
  careers("gorilla-logic", "Gorilla Logic", "https://gorillalogic.com/careers/open-roles/", "Hoje só Colômbia e Costa Rica; negociável conforme o fit."),
  careers("lumenalta", "Lumenalta", "https://lumenalta.com/remote-jobs"),
  careers("bydrec", "Bydrec", "https://www.bydrec.com/techjobs#job-openings"),
  careers("latamcent", "Latamcent", "https://latamcent.com/careers/"),
  careers("remotebase", "Remotebase", "https://remotebase.com/jobs"),
  careers("allianceit", "AllianceIT", "https://www.allianceit.com/careers/"),
  careers("devsdata", "Devs Data", "https://devsdata.com/careers/"),
  network("turing", "Turing", "https://www.turing.com/"),
  network("arc", "Arc.dev", "https://arc.dev/"),
  network("strider", "Strider", "https://www.onstrider.com/"),
  network("andela", "Andela", "https://www.andela.com/for-talent#join-the-network"),
  network("bairesdev", "BairesDev", "https://www.bairesdev.com/"),
  network("revelo", "Revelo", "https://www.revelo.com.br/"),
  network("toptal", "Toptal", "https://www.toptal.com/"),
  network("terminal", "Terminal", "https://www.terminal.io/engineers"),
  network("nearsure", "Nearsure", "https://info.nearsure.com/techs"),
  network("adeva", "Adeva", "https://app.adevait.com/apply"),
  network("lemon-io", "Lemon.io", "https://lemon.io/for-developers/"),
  network("arionkoder", "Arionkoder", "https://www.arionkoder.com/"),
];
