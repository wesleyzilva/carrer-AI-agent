import type { DiscoveredJob } from "../types.js";
import { eligibilityFromRegions, htmlToText, withFacts } from "../text.js";

/** Formato da API do Remotive (https://github.com/remotive-com/remote-jobs-api). */
interface RemotiveJob {
  id?: number;
  url?: string;
  title?: string;
  company_name?: string;
  category?: string;
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

/** Uma chamada por dia traz todas as vagas; os termos pedem no máximo 4 por dia. */
export const REMOTIVE_URL = "https://remotive.com/api/remote-jobs";

export function normalizeRemotive(json: unknown): DiscoveredJob[] {
  const jobs = (json as { jobs?: RemotiveJob[] } | null)?.jobs ?? [];
  return jobs.flatMap((job): DiscoveredJob[] => {
    if (!job.title || !job.company_name || !job.url) return [];
    const employmentType = job.job_type?.replace(/_/g, " ");
    const salary = job.salary?.trim() || undefined;
    return [
      {
        title: job.title,
        company: job.company_name,
        url: job.url,
        location: job.candidate_required_location || undefined,
        salaryText: salary,
        employmentType,
        eligibleFromBrazil: eligibilityFromRegions(job.candidate_required_location),
        description: withFacts(htmlToText(job.description), { employmentType, salary }),
        source: "remotive",
        postedAt: job.publication_date,
      },
    ];
  });
}
