import { describe, expect, it } from "vitest";
import { makeOutreachRepos, openDb } from "./index.js";

const repo = () => makeOutreachRepos(openDb(":memory:"));
const URL = "https://www.linkedin.com/in/Ana-Lima/?trk=abc";
const blocks = [{ id: "abertura", version: 1 }];

describe("recrutadores", () => {
  it("normaliza a URL, não duplica e gera um slug opaco", () => {
    const r = repo();
    const a = r.addRecruiter({ name: "Ana Lima", linkedinUrl: URL });
    expect(a.created).toBe(true);
    expect(a.recruiter.linkedinUrl).toBe("linkedin.com/in/ana-lima");
    expect(a.recruiter.slug).toMatch(/^r-[0-9a-f]{6}$/);
    expect(a.recruiter.slug).not.toMatch(/ana|lima/i);
    const b = r.addRecruiter({ name: "Ana L.", linkedinUrl: "linkedin.com/in/ana-lima" });
    expect(b.created).toBe(false);
    expect(b.recruiter.id).toBe(a.recruiter.id);
  });

  it("recusa URL que não é perfil", () => {
    expect(() => repo().addRecruiter({ name: "X", linkedinUrl: "https://example.com/in/x" })).toThrow(/URL de perfil inválida/);
  });
});

describe("ledger de toques", () => {
  it("rascunho não conta como enviado; confirmar grava os blocos e avança o status", () => {
    const r = repo();
    const { recruiter } = r.addRecruiter({ name: "Ana Lima", linkedinUrl: URL });
    const draft = r.saveDraft(recruiter.id, { kind: "first_message", blocks, body: "oi", utmContent: recruiter.slug });
    expect(r.history(recruiter.id)).toEqual([]);
    expect(r.latestDraft(recruiter.id)?.id).toBe(draft.id);

    r.confirmDraft(draft.id, { sentAt: "2026-12-01T10:00:00.000Z", blocks, body: "oi editado" });
    const h = r.history(recruiter.id);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ direction: "out", kind: "first_message", body: "oi editado" });
    expect(r.latestDraft(recruiter.id)).toBeNull();
    expect(r.getRecruiter(recruiter.id)?.status).toBe("messaged");
  });

  it("gerar de novo substitui o rascunho anterior", () => {
    const r = repo();
    const { recruiter } = r.addRecruiter({ name: "Ana Lima", linkedinUrl: URL });
    r.saveDraft(recruiter.id, { kind: "first_message", blocks, body: "v1", utmContent: recruiter.slug });
    r.saveDraft(recruiter.id, { kind: "first_message", blocks, body: "v2", utmContent: recruiter.slug });
    expect(r.latestDraft(recruiter.id)?.body).toBe("v2");
  });

  it("resposta guarda só a data, nunca o texto, e muda o status", () => {
    const r = repo();
    const { recruiter } = r.addRecruiter({ name: "Ana Lima", linkedinUrl: URL, status: "messaged" });
    r.recordTouch(recruiter.id, { direction: "in", kind: "reply", sentAt: "2026-12-02T10:00:00.000Z", body: "texto secreto do recrutador" });
    expect(r.history(recruiter.id)[0]?.body).toBeNull();
    expect(r.getRecruiter(recruiter.id)?.status).toBe("replied");
  });

  it("nota de convite não muda o status de quem já respondeu, e mensagem minha não rebaixa", () => {
    const r = repo();
    const { recruiter } = r.addRecruiter({ name: "Ana Lima", linkedinUrl: URL, status: "in_conversation" });
    r.recordTouch(recruiter.id, { direction: "out", kind: "followup", sentAt: "2026-12-03T10:00:00.000Z", blocks });
    expect(r.getRecruiter(recruiter.id)?.status).toBe("in_conversation");
  });

  it("importar duas vezes o mesmo hash não duplica", () => {
    const r = repo();
    const { recruiter } = r.addRecruiter({ name: "Ana Lima", linkedinUrl: URL, source: "import" });
    const t = { direction: "out" as const, kind: "first_message" as const, sentAt: "2026-11-20T10:00:00.000Z", blocks, contentHash: "h1", imported: true };
    expect(r.recordTouch(recruiter.id, t)).not.toBeNull();
    expect(r.recordTouch(recruiter.id, t)).toBeNull();
    expect(r.history(recruiter.id)).toHaveLength(1);
  });

  it("reconcileStatus: resposta depois da minha mensagem = replied; só minhas = messaged", () => {
    const r = repo();
    const a = r.addRecruiter({ name: "Ana", linkedinUrl: "linkedin.com/in/ana" }).recruiter;
    r.recordTouch(a.id, { direction: "out", kind: "first_message", sentAt: "2026-11-01T10:00:00.000Z", contentHash: "a1", imported: true });
    r.recordTouch(a.id, { direction: "in", kind: "reply", sentAt: "2026-11-02T10:00:00.000Z", contentHash: "a2", imported: true });
    r.reconcileStatus(a.id);
    expect(r.getRecruiter(a.id)?.status).toBe("replied");

    const b = r.addRecruiter({ name: "Bia", linkedinUrl: "linkedin.com/in/bia" }).recruiter;
    r.recordTouch(b.id, { direction: "out", kind: "first_message", sentAt: "2026-11-01T10:00:00.000Z", contentHash: "b1", imported: true });
    r.reconcileStatus(b.id);
    expect(r.getRecruiter(b.id)?.status).toBe("messaged");
  });
});
