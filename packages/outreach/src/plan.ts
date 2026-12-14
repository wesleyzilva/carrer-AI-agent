import type { BlockRef, OutreachLang, RecruiterStatus, TouchKind } from "@career/core";
import { BLOCKS, type Block, type BlockRole } from "./blocks.js";
import { checkOutgoing } from "./check.js";
import { DEFAULT_LIMITS, PORTFOLIO_URL, portfolioLink, type OutreachLimits } from "./limits.js";

const DAY_MS = 86_400_000;

/** O que o planejador precisa saber de um toque passado (vem do ledger). */
export interface TouchRecord {
  direction: "out" | "in";
  kind: string;
  sentAt: string;
  blocks: readonly BlockRef[];
}

export interface PlanInput {
  recruiter: { name: string; slug: string; language: OutreachLang; status: RecruiterStatus };
  history: readonly TouchRecord[];
  kind?: TouchKind | undefined;
  /** Frase livre sobre a vaga ou a empresa. Passa pelo mesmo guard anti-alucinação do resto. */
  hook?: string | undefined;
  now?: Date | undefined;
  /** Ignora cadência, "cold" e "closed". Nunca ignora o que já foi enviado. */
  force?: boolean | undefined;
  limits?: OutreachLimits | undefined;
  blocks?: readonly Block[] | undefined;
  portfolioUrl?: string | undefined;
  /** Conferência extra (ex.: `outgoingProblems` com a política privada). */
  extraCheck?: ((text: string) => string[]) | undefined;
}

export interface PlannedBlock extends BlockRef {
  /** true quando o recrutador já recebeu uma versão anterior deste bloco. */
  updated: boolean;
  chars: number;
}

export type PlanFailureReason = "closed" | "cold" | "cadence" | "nothing_new" | "awaiting_accept";

export interface PlanFailure {
  ok: false;
  reason: PlanFailureReason;
  message: string;
  /** Data mínima (YYYY-MM-DD) para o próximo envio, quando a razão é a cadência. */
  nextAt?: string | undefined;
}

export interface PlanSuccess {
  ok: true;
  kind: TouchKind;
  text: string;
  chars: number;
  maxChars: number;
  /** Blocos novos deste toque (os que entram no "já enviado" depois do envio). */
  blocks: PlannedBlock[];
  refs: BlockRef[];
  alreadySent: string[];
  deferred: { id: string; reason: "budget" | "max_optional" }[];
  pending: { id: string; reason: string }[];
  /** Avisos que não bloqueiam (ex.: gancho ignorado na nota de convite). */
  notes: string[];
  /** Problemas de conferência; vazio = pronto para colar. */
  issues: string[];
}

export type PlanResult = PlanSuccess | PlanFailure;

/** Primeiro nome para a saudação; undefined se não houver um nome utilizável. */
export function firstNameOf(name: string): string | undefined {
  for (const token of name.trim().split(/\s+/)) {
    if (/^(dr|dra|mr|mrs|ms|prof)\.?$/i.test(token)) continue;
    const m = /^\p{L}[\p{L}'’-]*/u.exec(token);
    if (m && m[0].length >= 2) return m[0];
  }
  return undefined;
}

/** Maior versão já enviada de cada bloco, olhando só o que eu enviei. */
export function sentVersions(history: readonly TouchRecord[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of history) {
    if (t.direction !== "out") continue;
    for (const b of t.blocks) out.set(b.id, Math.max(out.get(b.id) ?? 0, b.version));
  }
  return out;
}

const fail = (reason: PlanFailureReason, message: string, nextAt?: string): PlanFailure => ({ ok: false, reason, message, nextAt });
const ms = (iso: string) => Date.parse(iso);

function cadenceFailure(input: PlanInput, limits: OutreachLimits, now: Date): PlanFailure | null {
  const { status } = input.recruiter;
  if (status === "cold") return fail("cold", "marcado como cold: sem resposta depois dos follow-ups. Use --force só se houver algo realmente novo.");
  if (status === "replied" || status === "in_conversation") return null;

  const sends = input.history.filter((t) => t.direction === "out" && t.kind !== "invite_note");
  if (!sends.length) return null;
  const lastOut = Math.max(...sends.map((t) => ms(t.sentAt)));
  const ins = input.history.filter((t) => t.direction === "in").map((t) => ms(t.sentAt));
  const lastIn = ins.length ? Math.max(...ins) : null;
  if (lastIn !== null && lastIn >= lastOut) return null; // o recrutador falou por último

  const followups = sends.filter((t) => t.kind === "followup" && (lastIn === null || ms(t.sentAt) > lastIn)).length;
  if (followups >= limits.maxFollowupsWithoutReply) {
    return fail("cold", `${followups} follow-ups sem resposta. Pare por aqui ou marque como cold (recruiter status <id> cold).`);
  }
  const next = lastOut + limits.followupGapDays * DAY_MS;
  if (now.getTime() < next) {
    const nextAt = new Date(next).toISOString().slice(0, 10);
    return fail("cadence", `último envio em ${new Date(lastOut).toISOString().slice(0, 10)}; o próximo só a partir de ${nextAt}.`, nextAt);
  }
  return null;
}

function render(block: Block, lang: OutreachLang, ctx: { name: string; url: string }): string {
  return block.text[lang].replaceAll("{name}", ctx.name).replaceAll("{url}", ctx.url);
}

interface Piece {
  order: number;
  text: string;
  ref?: BlockRef;
  updated?: boolean;
}

/**
 * Decide o que vai no próximo toque, sem repetir o que já foi dito:
 * - bloco já enviado na versão atual não entra de novo; versão nova entra como atualização;
 * - follow-up só leva o que é novo (até `maxOptionalBlocks` por vez) e respeita a cadência;
 * - bloco pendente (número ainda não confirmado) nunca entra;
 * - o texto fica dentro do limite do tipo de toque; o que não coube é adiado, não perdido.
 * Função pura: não grava nada e não envia nada.
 */
export function planTouch(input: PlanInput): PlanResult {
  const limits = input.limits ?? DEFAULT_LIMITS;
  const blocks = input.blocks ?? BLOCKS;
  const now = input.now ?? new Date();
  const { status, language, slug, name } = input.recruiter;
  const force = input.force === true;

  if (status === "closed" && !force) return fail("closed", "recrutador encerrado. Use --force só se ele voltou a falar com você.");

  const outs = input.history.filter((t) => t.direction === "out");
  const messaged = outs.some((t) => t.kind !== "invite_note");
  const noteSent = outs.some((t) => t.kind === "invite_note");

  let kind = input.kind;
  if (!kind) {
    if (messaged) kind = "followup";
    else if (status === "invite_pending") {
      if (noteSent) return fail("awaiting_accept", "a nota do convite já foi enviada; aguarde o aceite (recruiter status <id> connected).");
      kind = "invite_note";
    } else kind = "first_message";
  }
  if (kind === "invite_note" && noteSent) return fail("nothing_new", "a nota do convite já foi enviada para este recrutador.");
  if (kind !== "invite_note" && status === "invite_pending" && !force) {
    return fail("awaiting_accept", "convite ainda não aceito; mensagem só depois de conectar (recruiter status <id> connected).");
  }
  if (kind !== "invite_note" && !force) {
    const blocked = cadenceFailure(input, limits, now);
    if (blocked) return blocked;
  }

  const first = firstNameOf(name);
  const ctx = { name: first ? ` ${first}` : "", url: portfolioLink(slug, input.portfolioUrl ?? PORTFOLIO_URL) };
  const sent = sentVersions(input.history);
  const maxChars = limits.maxChars[kind];
  const notes: string[] = [];

  const roleOf = (b: Block): BlockRole | undefined => b.use[kind];
  const inKind = blocks.filter((b) => roleOf(b) !== undefined);

  const pieces: Piece[] = [];
  const alreadySent: string[] = [];
  const pending: { id: string; reason: string }[] = [];
  const deferred: { id: string; reason: "budget" | "max_optional" }[] = [];

  const sentState = (b: Block): "current" | "outdated" | "never" => {
    const v = sent.get(b.id);
    return v === undefined ? "never" : v >= b.version ? "current" : "outdated";
  };

  for (const b of inKind.filter((x) => roleOf(x) === "framing").sort((a, z) => a.order - z.order)) {
    pieces.push({ order: b.order, text: render(b, language, ctx) });
  }

  for (const b of inKind.filter((x) => roleOf(x) === "core").sort((a, z) => a.order - z.order)) {
    const state = sentState(b);
    if (state === "current") alreadySent.push(b.id);
    else if (b.status === "pending") pending.push({ id: b.id, reason: b.pendingReason ?? "pendente" });
    else pieces.push({ order: b.order, text: render(b, language, ctx), ref: { id: b.id, version: b.version }, updated: state === "outdated" });
  }

  const hook = input.hook?.trim();
  if (hook) {
    if (kind === "invite_note") notes.push("gancho ignorado: a nota do convite é curta demais para ele.");
    else pieces.push({ order: 15, text: hook });
  }

  const length = (list: readonly Piece[]) => [...list].sort((a, z) => a.order - z.order).map((p) => p.text).join("\n\n").length;
  let newOptional = 0;
  for (const b of inKind.filter((x) => roleOf(x) === "optional").sort((a, z) => a.priority - z.priority)) {
    const state = sentState(b);
    if (state === "current") {
      alreadySent.push(b.id);
      continue;
    }
    if (b.status === "pending") {
      pending.push({ id: b.id, reason: b.pendingReason ?? "pendente" });
      continue;
    }
    const piece: Piece = { order: b.order, text: render(b, language, ctx), ref: { id: b.id, version: b.version }, updated: state === "outdated" };
    if (newOptional >= limits.maxOptionalBlocks[kind]) deferred.push({ id: b.id, reason: "max_optional" });
    else if (length([...pieces, piece]) > maxChars) deferred.push({ id: b.id, reason: "budget" });
    else {
      pieces.push(piece);
      newOptional++;
    }
  }

  const tracked = pieces.filter((p) => p.ref);
  if (!tracked.length && !hook) {
    const why = [
      alreadySent.length ? `já enviados: ${alreadySent.join(", ")}` : "",
      pending.length ? `pendentes: ${pending.map((p) => p.id).join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return fail("nothing_new", `nada novo a dizer${why ? ` (${why})` : ""}. Traga uma vaga, uma evidência ou espere a resposta.`);
  }

  pieces.sort((a, z) => a.order - z.order);
  const text = pieces.map((p) => p.text).join("\n\n");
  const refs = tracked.map((p) => p.ref as BlockRef);

  return {
    ok: true,
    kind,
    text,
    chars: text.length,
    maxChars,
    blocks: tracked.map((p) => ({ ...(p.ref as BlockRef), updated: p.updated === true, chars: p.text.length })),
    refs,
    alreadySent,
    deferred,
    pending,
    notes,
    issues: checkOutgoing(text, { maxChars, blocks, extra: input.extraCheck }),
  };
}
