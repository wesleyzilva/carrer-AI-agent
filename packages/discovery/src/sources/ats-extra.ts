import type { AtsBoard } from "@career/config";
import type { DiscoveredJob } from "../types.js";
import { htmlToText, isOpenToBrazil, withFacts } from "../text.js";

/**
 * SmartRecruiters, Workable, BambooHR e Workday. Os formatos abaixo vêm da documentação e dos exemplos
 * públicos de cada fornecedor e ainda NÃO foram conferidos ao vivo: rode `pnpm career boards` antes de confiar.
 * Campo ausente nunca derruba a leitura: a vaga sem título ou link é descartada, o resto é opcional.
 */

// ---------- SmartRecruiters (https://developers.smartrecruiters.com/docs/posting-api) ----------

interface SmartRecruitersPosting {
  id?: string;
  name?: string;
  releasedDate?: string;
  company?: { name?: string };
  typeOfEmployment?: { label?: string };
  location?: { city?: string; region?: string; country?: string; remote?: boolean; hybrid?: boolean; fullLocation?: string };
}

export function normalizeSmartRecruiters(json: unknown, board: AtsBoard): DiscoveredJob[] {
  const postings = (json as { content?: SmartRecruitersPosting[] } | null)?.content ?? [];
  return postings.flatMap((posting): DiscoveredJob[] => {
    if (!posting.name || !posting.id) return [];
    const loc = posting.location;
    const place = loc?.fullLocation || [loc?.city, loc?.region, loc?.country?.toUpperCase()].filter(Boolean).join(", ");
    const employmentType = posting.typeOfEmployment?.label;
    const workplace = loc?.remote ? "remote" : loc?.hybrid ? "hybrid" : undefined;
    return [
      {
        title: posting.name,
        company: posting.company?.name || board.company,
        url: `https://jobs.smartrecruiters.com/${encodeURIComponent(board.token)}/${encodeURIComponent(posting.id)}`,
        location: [place, workplace === "remote" ? "Remote" : workplace === "hybrid" ? "Hybrid" : ""].filter(Boolean).join(" · ") || undefined,
        employmentType,
        workModelHint: workplace,
        eligibleFromBrazil: loc?.country?.toLowerCase() === "br" || isOpenToBrazil(place) ? true : workplace === "hybrid" ? false : undefined,
        description: withFacts("", { employmentType }),
        source: "smartrecruiters",
        postedAt: posting.releasedDate,
      },
    ];
  });
}

// ---------- Workable (widget da conta: https://workable.readme.io/) ----------

interface WorkableJob {
  title?: string;
  url?: string;
  shortlink?: string;
  employment_type?: string;
  telecommuting?: boolean;
  country?: string;
  city?: string;
  state?: string;
  description?: string;
  published_on?: string;
  created_at?: string;
}

export function normalizeWorkable(json: unknown, board: AtsBoard): DiscoveredJob[] {
  const jobs = (json as { jobs?: WorkableJob[] } | null)?.jobs ?? [];
  return jobs.flatMap((job): DiscoveredJob[] => {
    const url = job.url || job.shortlink;
    if (!job.title || !url) return [];
    const place = [job.city, job.state, job.country].filter(Boolean).join(", ");
    return [
      {
        title: job.title,
        company: board.company,
        url,
        location: [place, job.telecommuting ? "Remote" : ""].filter(Boolean).join(" · ") || undefined,
        employmentType: job.employment_type,
        workModelHint: job.telecommuting ? "remote" : undefined,
        eligibleFromBrazil: /^(br|brazil|brasil)$/i.test(job.country ?? "") || isOpenToBrazil(place) ? true : undefined,
        description: withFacts(htmlToText(job.description), { employmentType: job.employment_type }),
        source: "workable",
        postedAt: job.published_on ?? job.created_at,
      },
    ];
  });
}

// ---------- BambooHR (<token>.bamboohr.com/careers/list; sem API documentada) ----------

interface BambooJob {
  id?: string | number;
  jobOpeningName?: string;
  employmentStatusLabel?: string;
  isRemote?: boolean | null;
  location?: { city?: string; state?: string; country?: string } | null;
}

export function normalizeBambooHr(json: unknown, board: AtsBoard): DiscoveredJob[] {
  const jobs = (json as { result?: BambooJob[] } | null)?.result ?? [];
  return jobs.flatMap((job): DiscoveredJob[] => {
    if (!job.jobOpeningName || job.id === undefined || job.id === null) return [];
    const place = [job.location?.city, job.location?.state, job.location?.country].filter(Boolean).join(", ");
    return [
      {
        title: job.jobOpeningName,
        company: board.company,
        url: `https://${encodeURIComponent(board.token)}.bamboohr.com/careers/${encodeURIComponent(String(job.id))}`,
        location: [place, job.isRemote ? "Remote" : ""].filter(Boolean).join(" · ") || undefined,
        employmentType: job.employmentStatusLabel,
        workModelHint: job.isRemote ? "remote" : undefined,
        eligibleFromBrazil: isOpenToBrazil(place) ? true : undefined,
        description: withFacts("", { employmentType: job.employmentStatusLabel }),
        source: "bamboohr",
      },
    ];
  });
}

// ---------- Workday (POST .../wday/cxs/<tenant>/<site>/jobs; sem API documentada) ----------

interface WorkdayPosting {
  title?: string;
  externalPath?: string;
  locationsText?: string;
  postedOn?: string;
  remoteType?: string;
}

/** "Posted Today", "Posted Yesterday", "Posted 5 Days Ago", "Posted 30+ Days Ago" → data ISO (dia). */
export function parseWorkdayPostedOn(text: string | undefined, now: Date = new Date()): string | undefined {
  const t = (text ?? "").toLowerCase();
  let days: number | null = null;
  if (/today/.test(t)) days = 0;
  else if (/yesterday/.test(t)) days = 1;
  else {
    const match = /(\d+)\+?\s*days?/.exec(t);
    if (match) days = Number(match[1]);
  }
  if (days === null) return undefined;
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** remoteType do Workday: Remote, Flex/Hybrid, On-site. */
function workdayWorkModel(raw: string | undefined): string | undefined {
  const t = (raw ?? "").toLowerCase();
  if (/remote/.test(t)) return "remote";
  if (/flex|hybrid/.test(t)) return "hybrid";
  if (/on-?site/.test(t)) return "onsite";
  return undefined;
}

export function normalizeWorkday(json: unknown, board: AtsBoard): DiscoveredJob[] {
  const postings = (json as { jobPostings?: WorkdayPosting[] } | null)?.jobPostings ?? [];
  const w = board.workday;
  if (!w) return [];
  return postings.flatMap((posting): DiscoveredJob[] => {
    if (!posting.title || !posting.externalPath) return [];
    const location = posting.locationsText;
    return [
      {
        title: posting.title,
        company: board.company,
        url: `https://${board.token}.wd${w.dc}.myworkdayjobs.com/${encodeURIComponent(w.site)}${posting.externalPath}`,
        location: location || undefined,
        workModelHint: workdayWorkModel(posting.remoteType),
        eligibleFromBrazil: isOpenToBrazil(location ?? "") ? true : undefined,
        // A listagem do Workday não traz o texto da vaga: o guardrail relê depois, com a descrição vazia.
        description: "",
        source: "workday",
        postedAt: parseWorkdayPostedOn(posting.postedOn),
      },
    ];
  });
}
