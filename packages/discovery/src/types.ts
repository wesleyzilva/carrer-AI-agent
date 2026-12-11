import type { AtsBoard, DiscoverySourceId } from "@career/config";
import type { RawJob } from "@career/core";

/** Vaga normalizada de uma fonte de descoberta. */
export interface DiscoveredJob extends RawJob {
  /** Tipo de contratação como a fonte informa (Contract, FullTime, freelance...). */
  employmentType?: string | undefined;
  /**
   * Se a fonte diz, de forma estruturada, se a vaga aceita quem trabalha do Brasil.
   * `false` bloqueia antes dos guardrails; `undefined` deixa o texto decidir.
   */
  eligibleFromBrazil?: boolean | undefined;
}

/** Requisição que devolve JSON: GET, ou POST com corpo JSON (Workday). Injetável para testes. */
export type FetchJson = (url: string, init?: { body?: string }) => Promise<unknown>;

/** Uma requisição planejada para uma fonte. */
export interface PlannedRequest {
  source: DiscoverySourceId;
  url: string;
  board?: AtsBoard | undefined;
  /** Corpo JSON de um POST (Workday). Sem corpo, é GET. */
  body?: string | undefined;
}

export interface SourceResult {
  source: DiscoverySourceId;
  /** Requisições feitas nesta execução. */
  requests: number;
  /** Requisições puladas pelo teto diário da fonte. */
  skippedByLimit: number;
  /** Vagas que a fonte devolveu, antes do filtro de cargo. */
  fetched: number;
  /** Vagas do cargo-alvo, prontas para os guardrails. */
  jobs: DiscoveredJob[];
  errors: string[];
}
