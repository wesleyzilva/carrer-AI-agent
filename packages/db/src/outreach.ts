import { randomBytes } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import { normalizeProfileUrl, type BlockRef, type OutreachLang, type RecruiterStatus, type TouchKind } from "@career/core";
import type { Db } from "./client.js";
import { recruiterTouches, recruiters, type Recruiter, type RecruiterTouch } from "./schema.js";

export interface NewTouch {
  direction: "out" | "in";
  kind: TouchKind | "reply";
  sentAt: string;
  blocks?: BlockRef[] | undefined;
  /** Texto enviado. Em toque `in` nunca se guarda o texto, só a data. */
  body?: string | undefined;
  utmContent?: string | undefined;
  contentHash?: string | undefined;
  imported?: boolean | undefined;
}

export function parseBlocks(t: Pick<RecruiterTouch, "blocksJson">): BlockRef[] {
  try {
    const v = JSON.parse(t.blocksJson) as unknown;
    return Array.isArray(v) ? (v as BlockRef[]) : [];
  } catch {
    return [];
  }
}

/** Ledger de relacionamento com recrutadores (LinkedIn). O envio é sempre manual. */
export function makeOutreachRepos(db: Db) {
  const stamp = () => new Date().toISOString();

  function newSlug(): string {
    for (;;) {
      const slug = `r-${randomBytes(3).toString("hex")}`;
      if (!db.select().from(recruiters).where(eq(recruiters.slug, slug)).get()) return slug;
    }
  }

  function getRecruiter(id: number): Recruiter | null {
    return db.select().from(recruiters).where(eq(recruiters.id, id)).get() ?? null;
  }

  function findByUrl(url: string): Recruiter | null {
    const norm = normalizeProfileUrl(url);
    if (!norm) return null;
    return db.select().from(recruiters).where(eq(recruiters.linkedinUrl, norm)).get() ?? null;
  }

  function addRecruiter(v: {
    name: string;
    linkedinUrl: string;
    company?: string | undefined;
    language?: OutreachLang | undefined;
    status?: RecruiterStatus | undefined;
    source?: "manual" | "import" | undefined;
    connectedOn?: string | undefined;
    notes?: string | undefined;
  }): { recruiter: Recruiter; created: boolean } {
    const url = normalizeProfileUrl(v.linkedinUrl);
    if (!url) throw new Error(`URL de perfil inválida: ${v.linkedinUrl} (esperado linkedin.com/in/<perfil>)`);
    const existing = findByUrl(url);
    if (existing) return { recruiter: existing, created: false };
    const recruiter = db
      .insert(recruiters)
      .values({
        slug: newSlug(),
        name: v.name.trim() || "?",
        company: v.company ?? null,
        linkedinUrl: url,
        language: v.language ?? "en",
        status: v.status ?? "connected",
        source: v.source ?? "manual",
        connectedOn: v.connectedOn ?? null,
        notes: v.notes ?? null,
      })
      .returning()
      .get();
    return { recruiter, created: true };
  }

  function listRecruiters(opts: { status?: RecruiterStatus | undefined; limit?: number | undefined } = {}): Recruiter[] {
    const q = db.select().from(recruiters).orderBy(desc(recruiters.updatedAt)).limit(opts.limit ?? 100);
    return opts.status ? q.where(eq(recruiters.status, opts.status)).all() : q.all();
  }

  function setStatus(id: number, status: RecruiterStatus) {
    db.update(recruiters).set({ status, updatedAt: stamp() }).where(eq(recruiters.id, id)).run();
  }

  function setLanguage(id: number, language: OutreachLang) {
    db.update(recruiters).set({ language, updatedAt: stamp() }).where(eq(recruiters.id, id)).run();
  }

  /** Toques já enviados ou recebidos (sem rascunhos), do mais antigo ao mais novo. */
  function history(recruiterId: number): RecruiterTouch[] {
    return db
      .select()
      .from(recruiterTouches)
      .where(and(eq(recruiterTouches.recruiterId, recruiterId), eq(recruiterTouches.state, "sent")))
      .orderBy(asc(recruiterTouches.sentAt), asc(recruiterTouches.id))
      .all();
  }

  function latestDraft(recruiterId: number): RecruiterTouch | null {
    return (
      db
        .select()
        .from(recruiterTouches)
        .where(and(eq(recruiterTouches.recruiterId, recruiterId), eq(recruiterTouches.state, "draft")))
        .orderBy(desc(recruiterTouches.id))
        .limit(1)
        .get() ?? null
    );
  }

  /** Um rascunho por recrutador: gerar de novo substitui o anterior. */
  function saveDraft(recruiterId: number, v: { kind: TouchKind; blocks: BlockRef[]; body: string; utmContent: string }): RecruiterTouch {
    db.delete(recruiterTouches).where(and(eq(recruiterTouches.recruiterId, recruiterId), eq(recruiterTouches.state, "draft"))).run();
    return db
      .insert(recruiterTouches)
      .values({
        recruiterId,
        direction: "out",
        kind: v.kind,
        state: "draft",
        blocksJson: JSON.stringify(v.blocks),
        body: v.body,
        utmContent: v.utmContent,
      })
      .returning()
      .get();
  }

  function discardDraft(recruiterId: number) {
    db.delete(recruiterTouches).where(and(eq(recruiterTouches.recruiterId, recruiterId), eq(recruiterTouches.state, "draft"))).run();
  }

  /** Grava um toque enviado (ou recebido) e avança o status do recrutador. */
  function recordTouch(recruiterId: number, v: NewTouch): RecruiterTouch | null {
    const row = db
      .insert(recruiterTouches)
      .values({
        recruiterId,
        direction: v.direction,
        kind: v.kind,
        state: "sent",
        sentAt: v.sentAt,
        blocksJson: JSON.stringify(v.blocks ?? []),
        body: v.direction === "out" ? (v.body ?? null) : null,
        utmContent: v.utmContent ?? null,
        contentHash: v.contentHash ?? null,
        imported: v.imported ?? false,
      })
      .onConflictDoNothing()
      .returning()
      .get();
    if (row) advanceStatus(recruiterId, v.direction, v.kind);
    return row ?? null;
  }

  /** Confirma o rascunho como enviado, com o texto que de fato foi para o LinkedIn. */
  function confirmDraft(draftId: number, v: { sentAt: string; blocks: BlockRef[]; body: string }): RecruiterTouch {
    const draft = db.select().from(recruiterTouches).where(eq(recruiterTouches.id, draftId)).get();
    if (!draft || draft.state !== "draft") throw new Error(`Rascunho ${draftId} não existe.`);
    const row = db
      .update(recruiterTouches)
      .set({ state: "sent", sentAt: v.sentAt, blocksJson: JSON.stringify(v.blocks), body: v.body })
      .where(eq(recruiterTouches.id, draftId))
      .returning()
      .get();
    advanceStatus(draft.recruiterId, "out", draft.kind as TouchKind);
    return row!;
  }

  /**
   * Status automático: nota de convite → invite_pending; mensagem minha → messaged;
   * resposta → replied. in_conversation, cold e closed só mudam por comando explícito.
   */
  function advanceStatus(recruiterId: number, direction: "out" | "in", kind: string) {
    const r = getRecruiter(recruiterId);
    if (!r) return;
    const current = r.status as RecruiterStatus;
    let next: RecruiterStatus = current;
    if (direction === "in") {
      if (current === "invite_pending" || current === "connected" || current === "messaged" || current === "cold") next = "replied";
    } else if (kind === "invite_note") {
      if (current === "connected") next = "invite_pending";
    } else if (current === "invite_pending" || current === "connected") {
      next = "messaged";
    }
    if (next !== current) setStatus(recruiterId, next);
    else db.update(recruiters).set({ updatedAt: stamp() }).where(eq(recruiters.id, recruiterId)).run();
  }

  /**
   * Recalcula o status depois de uma importação em lote: última coisa no histórico decide
   * (resposta depois da minha mensagem = replied; só minhas mensagens = messaged).
   */
  function reconcileStatus(recruiterId: number) {
    const r = getRecruiter(recruiterId);
    if (!r) return;
    const h = history(recruiterId);
    const lastOut = [...h].reverse().find((t) => t.direction === "out" && t.kind !== "invite_note");
    const lastIn = [...h].reverse().find((t) => t.direction === "in");
    const current = r.status as RecruiterStatus;
    if (current === "in_conversation" || current === "closed" || current === "cold") return;
    if (lastIn && (!lastOut || (lastIn.sentAt ?? "") >= (lastOut.sentAt ?? ""))) setStatus(recruiterId, "replied");
    else if (lastOut) setStatus(recruiterId, "messaged");
  }

  return {
    getRecruiter,
    findByUrl,
    addRecruiter,
    listRecruiters,
    setStatus,
    setLanguage,
    history,
    latestDraft,
    saveDraft,
    discardDraft,
    recordTouch,
    confirmDraft,
    reconcileStatus,
  };
}

export type OutreachRepos = ReturnType<typeof makeOutreachRepos>;
