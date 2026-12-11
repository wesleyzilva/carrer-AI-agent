import type { AtsFormSite } from "@career/config";

/** Qual ATS publica esta vaga, pelo endereço. null = ainda sem adaptador de formulário. */
export function atsFormSiteFromUrl(url: string): AtsFormSite | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === "greenhouse.io" || host.endsWith(".greenhouse.io")) return "greenhouse";
  if (host === "lever.co" || host.endsWith(".lever.co")) return "lever";
  if (host === "ashbyhq.com" || host.endsWith(".ashbyhq.com")) return "ashby";
  return null;
}

/**
 * Endereço da página com o formulário. Greenhouse: o formulário fica na própria vaga.
 * Lever: .../apply. Ashby: .../application. (Padrões de URL a validar em vagas reais.)
 */
export function formUrl(site: AtsFormSite, jobUrl: string): string {
  const u = new URL(jobUrl);
  u.hash = "";
  u.search = "";
  const path = u.pathname.replace(/\/+$/, "");
  if (site === "lever") u.pathname = path.endsWith("/apply") ? path : `${path}/apply`;
  else if (site === "ashby") u.pathname = path.endsWith("/application") ? path : `${path}/application`;
  else u.pathname = path;
  return u.toString();
}
