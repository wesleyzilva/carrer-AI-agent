import type { AtsBoard } from "@career/config";
import type { DiscoveredJob } from "../types.js";
import { htmlToText, isOpenToBrazil, periodWord, salaryLine, withFacts } from "../text.js";

/** URL pública de cada ATS para um board. */
export function atsUrl(board: AtsBoard): string {
  const token = encodeURIComponent(board.token);
  switch (board.ats) {
    case "greenhouse":
      return `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;
    case "lever":
      return `https://api.lever.co/v0/postings/${token}?mode=json`;
    case "ashby":
      return `https://api.ashbyhq.com/posting-api/job-board/${token}?includeCompensation=true`;
    case "smartrecruiters":
      return `https://api.smartrecruiters.com/v1/companies/${token}/postings?limit=100`;
    case "workable":
      return `https://apply.workable.com/api/v1/widget/accounts/${token}?details=true`;
    case "bamboohr":
      return `https://${token}.bamboohr.com/careers/list`;
    case "workday": {
      const w = board.workday;
      if (!w) throw new Error(`Workday ${board.company}: faltam dc e site em AtsBoard.workday`);
      return `https://${token}.wd${w.dc}.myworkdayjobs.com/wday/cxs/${token}/${encodeURIComponent(w.site)}/jobs`;
    }
  }
}

/** Corpo do POST de quem lista por POST (Workday); os outros ATS são GET. */
export function atsBody(board: AtsBoard): string | undefined {
  if (board.ats !== "workday") return undefined;
  return JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: board.workday?.searchText ?? "" });
}

// ---------- Greenhouse (https://developers.greenhouse.io/job-board.html) ----------

interface GreenhouseJob {
  title?: string;
  company_name?: string;
  absolute_url?: string;
  location?: { name?: string } | null;
  content?: string;
  first_published?: string;
  updated_at?: string;
  metadata?: Array<{ name?: string; value?: unknown }> | null;
}

export function normalizeGreenhouse(json: unknown, board: AtsBoard): DiscoveredJob[] {
  const jobs = (json as { jobs?: GreenhouseJob[] } | null)?.jobs ?? [];
  return jobs.flatMap((job): DiscoveredJob[] => {
    if (!job.title || !job.absolute_url) return [];
    const typeField = job.metadata?.find((m) => /employment type|job type|tipo de contrat/i.test(m.name ?? ""));
    const employmentType = typeof typeField?.value === "string" ? typeField.value : undefined;
    return [
      {
        title: job.title,
        company: job.company_name || board.company,
        url: job.absolute_url,
        location: job.location?.name || undefined,
        employmentType,
        description: withFacts(htmlToText(job.content), { employmentType }),
        source: "greenhouse",
        postedAt: job.first_published ?? job.updated_at,
      },
    ];
  });
}

// ---------- Lever (https://github.com/lever/postings-api) ----------

interface LeverPosting {
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  country?: string;
  workplaceType?: string;
  createdAt?: number;
  categories?: { commitment?: string; location?: string; allLocations?: string[]; team?: string } | null;
  descriptionPlain?: string;
  lists?: Array<{ text?: string; content?: string }>;
  additionalPlain?: string;
  salaryRange?: { currency?: string; interval?: string; min?: number; max?: number } | null;
}

export function normalizeLever(json: unknown, board: AtsBoard): DiscoveredJob[] {
  const postings = Array.isArray(json) ? (json as LeverPosting[]) : [];
  return postings.flatMap((posting): DiscoveredJob[] => {
    if (!posting.text || !posting.hostedUrl) return [];
    const locations = posting.categories?.allLocations?.length ? posting.categories.allLocations : [posting.categories?.location ?? ""];
    const location = locations.filter(Boolean).join("; ");
    const workplace = (posting.workplaceType ?? "").toLowerCase();
    const salary = posting.salaryRange
      ? salaryLine(posting.salaryRange.currency, posting.salaryRange.min, posting.salaryRange.max, periodWord(posting.salaryRange.interval))
      : undefined;
    const body = [
      posting.descriptionPlain ?? "",
      ...(posting.lists ?? []).map((list) => `${list.text ?? ""}\n${htmlToText(list.content)}`),
      posting.additionalPlain ?? "",
    ].join("\n");
    return [
      {
        title: posting.text,
        company: board.company,
        url: posting.hostedUrl,
        location: [location, workplace === "remote" ? "Remote" : workplace === "hybrid" ? "Hybrid" : ""].filter(Boolean).join(" · ") || undefined,
        salaryText: salary,
        employmentType: posting.categories?.commitment,
        workModelHint: workplace || undefined,
        // Presencial ou híbrido fora do Brasil não serve; no Brasil, serve; remoto fica para o texto.
        eligibleFromBrazil: posting.country === "BR" || isOpenToBrazil(location) ? true : workplace === "onsite" || workplace === "hybrid" ? false : undefined,
        description: withFacts(htmlToText(body), { employmentType: posting.categories?.commitment, salary }),
        source: "lever",
        postedAt: posting.createdAt ? new Date(posting.createdAt).toISOString() : undefined,
      },
    ];
  });
}

// ---------- Ashby (https://developers.ashbyhq.com/docs/public-job-posting-api) ----------

interface AshbyJob {
  title?: string;
  location?: string;
  secondaryLocations?: Array<{ location?: string }>;
  isListed?: boolean;
  isRemote?: boolean;
  workplaceType?: string;
  employmentType?: string;
  address?: { postalAddress?: { addressCountry?: string } } | null;
  jobUrl?: string;
  applyUrl?: string;
  descriptionPlain?: string;
  descriptionHtml?: string;
  publishedAt?: string;
  compensation?: {
    compensationTierSummary?: string;
    summaryComponents?: Array<{ compensationType?: string; interval?: string; currencyCode?: string | null; minValue?: number | null; maxValue?: number | null }>;
  } | null;
}

export function normalizeAshby(json: unknown, board: AtsBoard): DiscoveredJob[] {
  const jobs = (json as { jobs?: AshbyJob[] } | null)?.jobs ?? [];
  return jobs.flatMap((job): DiscoveredJob[] => {
    if (!job.title || !job.jobUrl || job.isListed === false) return [];
    const location = [job.location, ...(job.secondaryLocations ?? []).map((l) => l.location)].filter(Boolean).join("; ");
    const pay = job.compensation?.summaryComponents?.find((c) => c.compensationType === "Salary");
    const salary = pay ? salaryLine(pay.currencyCode, pay.minValue, pay.maxValue, periodWord(pay.interval)) : undefined;
    const country = job.address?.postalAddress?.addressCountry ?? "";
    const workplace = (job.workplaceType ?? "").toLowerCase();
    return [
      {
        title: job.title,
        company: board.company,
        url: job.jobUrl,
        location: [location, workplace === "remote" ? "Remote" : workplace === "hybrid" ? "Hybrid" : ""].filter(Boolean).join(" · ") || undefined,
        salaryText: salary,
        employmentType: job.employmentType,
        workModelHint: workplace || undefined,
        eligibleFromBrazil: /^(br|brazil|brasil)$/i.test(country) || isOpenToBrazil(location) ? true : workplace === "onsite" || workplace === "hybrid" ? false : undefined,
        description: withFacts(job.descriptionPlain || htmlToText(job.descriptionHtml), { employmentType: job.employmentType, salary }),
        source: "ashby",
        postedAt: job.publishedAt,
      },
    ];
  });
}
