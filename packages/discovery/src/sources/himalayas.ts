import type { DiscoveredJob } from "../types.js";
import { eligibilityFromRegions, htmlToText, periodWord, salaryLine, withFacts } from "../text.js";

/** Formato da busca do Himalayas (https://himalayas.app/docs/remote-jobs-api). */
interface HimalayasJob {
  title?: string;
  excerpt?: string;
  companyName?: string;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  salaryPeriod?: string | null;
  currency?: string | null;
  locationRestrictions?: string[];
  description?: string;
  pubDate?: number;
  applicationLink?: string;
  guid?: string;
}

export function himalayasUrls(queries: readonly string[]): string[] {
  return queries.map((query) => `https://himalayas.app/jobs/api/search?q=${encodeURIComponent(query)}`);
}

/** A candidatura usa o `applicationLink` do Himalayas, como pedem os termos da API. */
export function normalizeHimalayas(json: unknown): DiscoveredJob[] {
  const jobs = (json as { jobs?: HimalayasJob[] } | null)?.jobs ?? [];
  return jobs.flatMap((job): DiscoveredJob[] => {
    const url = job.applicationLink || job.guid;
    if (!job.title || !job.companyName || !url) return [];
    const restrictions = job.locationRestrictions ?? [];
    const salary = salaryLine(job.currency, job.minSalary, job.maxSalary, periodWord(job.salaryPeriod));
    return [
      {
        title: job.title,
        company: job.companyName,
        url,
        location: restrictions.length ? restrictions.join(", ") : "Worldwide",
        salaryText: salary,
        employmentType: job.employmentType,
        // Sem restrição de local = vaga aberta ao mundo.
        eligibleFromBrazil: restrictions.length ? eligibilityFromRegions(restrictions) : true,
        description: withFacts(htmlToText(job.description) || job.excerpt || "", { employmentType: job.employmentType, salary }),
        source: "himalayas",
        postedAt: job.pubDate ? new Date(job.pubDate * 1000).toISOString() : undefined,
      },
    ];
  });
}
