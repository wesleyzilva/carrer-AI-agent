import { DISCOVERY_SOURCES, DISCOVERY_USER_AGENT, type AtsBoard, type DiscoverySourceId } from "@career/config";
import { matchRole } from "@career/core";
import { atsBody, atsUrl, normalizeAshby, normalizeGreenhouse, normalizeLever } from "./sources/ats.js";
import { normalizeBambooHr, normalizeSmartRecruiters, normalizeWorkable, normalizeWorkday } from "./sources/ats-extra.js";
import { himalayasUrls, normalizeHimalayas } from "./sources/himalayas.js";
import { REMOTEOK_URL, normalizeRemoteOk } from "./sources/remoteok.js";
import { REMOTIVE_URL, normalizeRemotive } from "./sources/remotive.js";
import type { DiscoveredJob, FetchJson, PlannedRequest, SourceResult } from "./types.js";

export interface DiscoverOptions {
  sources: readonly DiscoverySourceId[];
  queries: readonly string[];
  boards: readonly AtsBoard[];
  fetchJson: FetchJson;
  /** Requisições já feitas hoje por fonte, para respeitar o teto diário de cada uma. */
  requestsToday?: Partial<Record<DiscoverySourceId, number>> | undefined;
  /** Pausa entre requisições, em ms (padrão 1500). */
  delayMs?: number | undefined;
}

/** Uma requisição por busca (Himalayas), uma por fonte (Remotive, Remote OK) e uma por board de ATS. */
export function planRequests(sources: readonly DiscoverySourceId[], queries: readonly string[], boards: readonly AtsBoard[]): PlannedRequest[] {
  const plan: PlannedRequest[] = [];
  for (const source of sources) {
    if (source === "himalayas") plan.push(...himalayasUrls(queries).map((url) => ({ source, url })));
    else if (source === "remotive") plan.push({ source, url: REMOTIVE_URL });
    else if (source === "remoteok") plan.push({ source, url: REMOTEOK_URL });
    else plan.push(...boards.filter((board) => board.ats === source).map((board) => ({ source, url: atsUrl(board), body: atsBody(board), board })));
  }
  return plan;
}

function normalize(request: PlannedRequest, json: unknown): DiscoveredJob[] {
  switch (request.source) {
    case "himalayas":
      return normalizeHimalayas(json);
    case "remotive":
      return normalizeRemotive(json);
    case "remoteok":
      return normalizeRemoteOk(json);
    case "greenhouse":
      return request.board ? normalizeGreenhouse(json, request.board) : [];
    case "lever":
      return request.board ? normalizeLever(json, request.board) : [];
    case "ashby":
      return request.board ? normalizeAshby(json, request.board) : [];
    case "smartrecruiters":
      return request.board ? normalizeSmartRecruiters(json, request.board) : [];
    case "workable":
      return request.board ? normalizeWorkable(json, request.board) : [];
    case "bamboohr":
      return request.board ? normalizeBambooHr(json, request.board) : [];
    case "workday":
      return request.board ? normalizeWorkday(json, request.board) : [];
  }
}

/** Vaga do cargo-alvo: o título casa com algum cluster de cargo (config/roles.ts). */
export const isTargetRole = (title: string) => matchRole(title).cluster !== null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Busca as fontes em sequência, uma requisição por vez, sem passar do teto diário de cada fonte.
 * Um erro numa requisição fica no resultado e não para as outras.
 */
export async function discover(opts: DiscoverOptions): Promise<SourceResult[]> {
  const results = new Map<DiscoverySourceId, SourceResult>();
  const used: Partial<Record<DiscoverySourceId, number>> = { ...opts.requestsToday };
  const seen = new Set<string>();
  const plan = planRequests(opts.sources, opts.queries, opts.boards);
  const delay = opts.delayMs ?? 1500;

  for (const [index, request] of plan.entries()) {
    const result = results.get(request.source) ?? { source: request.source, requests: 0, skippedByLimit: 0, fetched: 0, jobs: [], errors: [] };
    results.set(request.source, result);
    if ((used[request.source] ?? 0) >= DISCOVERY_SOURCES[request.source].maxRequestsPerDay) {
      result.skippedByLimit += 1;
      continue;
    }
    used[request.source] = (used[request.source] ?? 0) + 1;
    result.requests += 1;
    try {
      const jobs = normalize(request, await opts.fetchJson(request.url, request.body === undefined ? undefined : { body: request.body }));
      result.fetched += jobs.length;
      for (const job of jobs) {
        if (!isTargetRole(job.title) || seen.has(job.url)) continue;
        seen.add(job.url);
        result.jobs.push(job);
      }
    } catch (error) {
      result.errors.push(`${request.board?.company ?? DISCOVERY_SOURCES[request.source].label}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (delay > 0 && index < plan.length - 1) await sleep(delay);
  }
  return [...results.values()];
}

export interface BoardCheck {
  board: AtsBoard;
  total: number;
  target: number;
  error: string | null;
  /** Aviso sem erro: a API respondeu mas nenhuma vaga foi lida (formato diferente do esperado, ou board vazio). */
  note?: string | undefined;
}

/** Descreve a forma da resposta (chaves de topo ou tamanho da lista) para achar formato inesperado. */
export function describeShape(json: unknown): string {
  if (Array.isArray(json)) return `lista com ${json.length} item(ns)`;
  if (json && typeof json === "object") {
    const keys = Object.keys(json as Record<string, unknown>);
    return keys.length ? `chaves: ${keys.slice(0, 8).join(", ")}${keys.length > 8 ? "…" : ""}` : "objeto vazio";
  }
  return `tipo ${json === null ? "null" : typeof json}`;
}

/** Confere cada board de ATS: quantas vagas tem e quantas são do cargo-alvo. */
export async function checkBoards(boards: readonly AtsBoard[], fetchJson: FetchJson, delayMs = 1000): Promise<BoardCheck[]> {
  const checks: BoardCheck[] = [];
  for (const [index, board] of boards.entries()) {
    try {
      const body = atsBody(board);
      const json = await fetchJson(atsUrl(board), body === undefined ? undefined : { body });
      const jobs = normalize({ source: board.ats, url: atsUrl(board), board }, json);
      checks.push({
        board,
        total: jobs.length,
        target: jobs.filter((job) => isTargetRole(job.title)).length,
        error: null,
        note: jobs.length === 0 ? `0 vagas lidas (${describeShape(json)}); confira o formato com --raw` : undefined,
      });
    } catch (error) {
      checks.push({ board, total: 0, target: 0, error: error instanceof Error ? error.message : String(error) });
    }
    if (delayMs > 0 && index < boards.length - 1) await sleep(delayMs);
  }
  return checks;
}

/** Respostas que valem uma nova tentativa: limite de requisições e erros temporários do servidor. */
const RETRYABLE = new Set([429, 502, 503, 504]);

/**
 * GET (ou POST, se houver corpo) de JSON com User-Agent identificado e tempo limite.
 * Em 429/502/503/504 espera e tenta de novo (respeita Retry-After, até 30 s); depois das tentativas, falha com `HTTP <status>`.
 */
export function makeFetchJson(opts: { userAgent?: string; timeoutMs?: number; retryDelaysMs?: readonly number[] } = {}): FetchJson {
  const delays = opts.retryDelaysMs ?? [3_000, 8_000, 20_000];
  return async (url: string, init?: { body?: string }) => {
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(url, {
        method: init?.body === undefined ? "GET" : "POST",
        headers: {
          "User-Agent": opts.userAgent ?? DISCOVERY_USER_AGENT,
          Accept: "application/json",
          ...(init?.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(init?.body === undefined ? {} : { body: init.body }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      });
      if (response.ok) return response.json() as Promise<unknown>;
      const wait = delays[attempt];
      if (!RETRYABLE.has(response.status) || wait === undefined) throw new Error(`HTTP ${response.status}`);
      const retryAfter = Number(response.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 30_000) : wait);
    }
  };
}
