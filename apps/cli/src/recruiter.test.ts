import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPrivatePolicy } from "@career/config";
import { makeOutreachRepos, openDb } from "@career/db";
import { registerRecruiterCommands } from "./recruiter.js";

/** Fluxo completo pelo CLI, com banco em memória e relógio controlado. Nada vai para o LinkedIn. */
function setup() {
  const repo = makeOutreachRepos(openDb(":memory:"));
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.join(" ")));
  const run = async (...args: string[]) => {
    const program = new Command().exitOverride();
    registerRecruiterCommands(program, { outreach: () => repo, policy: () => loadPrivatePolicy({}) });
    lines.length = 0;
    process.exitCode = 0;
    await program.parseAsync(["node", "career", "recruiter", ...args], { from: "node" });
    return lines.join("\n");
  };
  return { repo, run, lines };
}

describe("career recruiter", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.exitCode = 0;
  });

  it("add → next → sent → next bloqueado pela cadência → reply → next liberado e sem repetir", async () => {
    const { repo, run } = setup();
    expect(await run("add", "--url", "https://www.linkedin.com/in/ana-lima", "--name", "Ana Lima", "--company", "Acme")).toMatch(/cadastrado: #1 Ana Lima · connected/);

    const first = await run("next", "1");
    expect(first).toContain("first_message");
    expect(first).toContain("Hi Ana, great to connect!");
    expect(first).toContain("utm_content=r-");
    expect(first).toContain("conferência ok");
    expect(repo.history(1)).toHaveLength(0); // rascunho ainda não é envio

    expect(await run("sent", "1", "--at", "2026-12-12")).toMatch(/registrado: #1.*status messaged/);

    const blocked = await run("next", "1");
    expect(blocked).toMatch(/sem toque agora \(cadence\)/);
    expect(process.exitCode).toBe(1);

    await run("reply", "1", "--at", "2026-12-13");
    const second = await run("next", "1");
    expect(second).toContain("followup");
    expect(second).not.toContain("great to connect");
    expect(second).toContain("novo neste toque: iniciativas, stack");
    expect(second).toMatch(/pendente, não usado: lideranca/);
  });

  it("sent --text-file reconhece os blocos do texto que você editou à mão", async () => {
    const { repo, run } = setup();
    await run("add", "--url", "linkedin.com/in/bruno-reis", "--name", "Bruno Reis");
    await run("next", "1");
    const dir = mkdtempSync(join(tmpdir(), "outreach-"));
    const file = join(dir, "editado.txt");
    writeFileSync(file, "Hi Bruno, great to connect! I combine technical leadership with hands-on AI Engineering and more.");
    await run("sent", "1", "--text-file", file, "--at", "2026-12-01");
    const ids = JSON.parse(repo.history(1)[0]!.blocksJson).map((b: { id: string }) => b.id);
    expect(ids).toEqual(["abertura", "stack"]);
  });

  it("import: simulação não grava; importação grava, é idempotente e só traz o cadastrado", async () => {
    const { repo, run } = setup();
    await run("add", "--url", "linkedin.com/in/ana-lima", "--name", "Ana Lima");
    const dir = mkdtempSync(join(tmpdir(), "li-export-"));
    const content = "Hi, great to connect! 14+ years in tech | 20+ projects delivered. Cloud Migration (M&A) and more.";
    writeFileSync(
      join(dir, "messages.csv"),
      [
        "CONVERSATION ID,CONVERSATION TITLE,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,SUBJECT,CONTENT,FOLDER",
        `c1,,Wesley Silva,https://www.linkedin.com/in/me,Ana Lima,https://www.linkedin.com/in/ana-lima,2026-11-20 10:00:00 UTC,,"${content}",INBOX`,
        `c2,,Wesley Silva,https://www.linkedin.com/in/me,Outro,https://www.linkedin.com/in/outro,2026-11-21 10:00:00 UTC,,"oi",INBOX`,
      ].join("\n"),
    );

    await run("import", dir, "--dry-run");
    expect(repo.history(1)).toHaveLength(0);

    expect(await run("import", dir)).toMatch(/1 recrutadores \(0 novos\), 1 toques novos/);
    expect(await run("import", dir)).toMatch(/0 toques novos/);
    expect(repo.listRecruiters()).toHaveLength(1);
    const ids = JSON.parse(repo.history(1)[0]!.blocksJson).map((b: { id: string }) => b.id);
    expect(ids).toEqual(["abertura", "credenciais", "iniciativas"]);
    expect(repo.getRecruiter(1)?.status).toBe("messaged");

    // O que veio do histórico não é repetido no próximo toque.
    vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
    const next = await run("next", "1");
    expect(next).toContain("já enviado antes: credenciais");
    expect(next).not.toContain("14+ years in tech");
  });

  it("erros de uso viram mensagem clara, não stack", async () => {
    const { run } = setup();
    await expect(run("next", "99")).rejects.toThrow(/não encontrado/);
    await expect(run("status", "99", "cold")).rejects.toThrow(/não encontrado/);
    await run("add", "--url", "linkedin.com/in/ana", "--name", "Ana");
    await expect(run("status", "1", "inexistente")).rejects.toThrow(/Status inválido/);
    await expect(run("sent", "1")).rejects.toThrow(/Não há rascunho/);
  });
});
