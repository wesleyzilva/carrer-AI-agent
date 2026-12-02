import type { DiscoveredJob } from "../types.js";
import { htmlToText, isOpenToBrazil, salaryLine, withFacts } from "../text.js";

/** Formato da API do Remote OK: lista cujo primeiro item é o aviso legal. */
interface RemoteOkJob {
  id?: string | number;
  position?: string;
  company?: string;
  url?: string;
  apply_url?: string;
  location?: string;
  description?: string;
  salary_min?: number;
  salary_max?: number;
  date?: string;
}

export const REMOTEOK_URL = "https://remoteok.com/api";

/** O link é a página do Remote OK, como pedem os termos (link de volta e crédito à fonte). */
export function normalizeRemoteOk(json: unknown): DiscoveredJob[] {
  const items = Array.isArray(json) ? (json as RemoteOkJob[]) : [];
  return items.flatMap((job): DiscoveredJob[] => {
    const url = job.url || job.apply_url;
    if (!job.position || !job.company || !url) return []; // o aviso legal não tem cargo
    const salary = salaryLine("USD", job.salary_min, job.salary_max, "year");
    return [
      {
        title: job.position,
        company: job.company,
        url,
        location: job.location || undefined,
        salaryText: salary,
        // "Worldwide" e "LATAM" liberam; o resto (inclusive "US Only") fica para os guardrails lerem.
        eligibleFromBrazil: isOpenToBrazil(job.location) ? true : undefined,
        description: withFacts(htmlToText(job.description), { salary }),
        source: "remoteok",
        postedAt: job.date,
      },
    ];
  });
}
