import { describe, expect, it } from "vitest";
import { BLOCKS, type Block } from "./blocks.js";
import { checkOutgoing } from "./check.js";
import { parseCsv, parseTable } from "./csv.js";
import { detectBlocks } from "./detect.js";
import { limitsFromEnv, portfolioLink } from "./limits.js";
import { parseConnections, parseExportDate, planImport, recruiterUrlsFromConnections } from "./linkedinExport.js";
import { firstNameOf, planTouch, type PlanInput, type PlanSuccess, type TouchRecord } from "./plan.js";

const NOW = new Date("2026-12-14T15:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const rec = (over: Partial<PlanInput["recruiter"]> = {}): PlanInput["recruiter"] => ({
  name: "Maria Souza",
  slug: "r-a1b2c3",
  language: "en",
  status: "connected",
  ...over,
});
const out = (kind: string, sentAt: string, ids: string[]): TouchRecord => ({
  direction: "out",
  kind,
  sentAt,
  blocks: ids.map((id) => ({ id, version: 1 })),
});
const inbound = (sentAt: string): TouchRecord => ({ direction: "in", kind: "reply", sentAt, blocks: [] });
const ok = (r: ReturnType<typeof planTouch>): PlanSuccess => {
  if (!r.ok) throw new Error(`esperava ok, veio ${r.reason}: ${r.message}`);
  return r;
};

const FIRST = ["abertura", "credenciais", "busca", "prova", "fechamento"];

describe("nomes e links", () => {
  it("extrai o primeiro nome e ignora tratamento", () => {
    expect(firstNameOf("Maria Souza")).toBe("Maria");
    expect(firstNameOf("Dr. João da Silva")).toBe("João");
    expect(firstNameOf("?")).toBeUndefined();
  });

  it("link com UTM por recrutador, âncora do #askToTPM e sem nome na URL", () => {
    const url = portfolioLink("r-a1b2c3");
    expect(url).toBe("https://wesleyzilva.github.io/portfolio/?utm_source=linkedin&utm_medium=dm&utm_campaign=recruiter&utm_content=r-a1b2c3#askToTPM");
  });

  it("limites vêm do .env quando definidos", () => {
    const l = limitsFromEnv({ LINKEDIN_NOTE_MAX: "300", OUTREACH_FOLLOWUP_GAP_DAYS: "10" });
    expect(l.maxChars.invite_note).toBe(300);
    expect(l.followupGapDays).toBe(10);
    expect(l.maxChars.first_message).toBe(900);
  });
});

describe("primeiro toque", () => {
  it("monta a primeira mensagem dentro do limite, com UTM, sem placeholder e sem o bloco pendente", () => {
    const p = ok(planTouch({ recruiter: rec(), history: [], now: NOW }));
    expect(p.kind).toBe("first_message");
    expect(p.blocks.map((b) => b.id)).toEqual(expect.arrayContaining(FIRST));
    expect(p.text).toContain("Hi Maria, great to connect!");
    expect(p.text).toContain("utm_content=r-a1b2c3#askToTPM");
    expect(p.text).not.toMatch(/\{[a-z]+\}/);
    expect(p.text).toMatch(/Applied AI Engineer \| Agentic TPM$/);
    expect(p.chars).toBeLessThanOrEqual(900);
    expect(p.issues).toEqual([]);
    expect(p.pending.map((x) => x.id)).toEqual(["lideranca"]);
    expect(p.text).not.toMatch(/30\+|4 squads/);
  });

  it("o que não coube fica adiado, não perdido; o que é curto ainda entra", () => {
    const p = ok(planTouch({ recruiter: rec(), history: [], now: NOW }));
    expect(p.deferred).toEqual([
      { id: "iniciativas", reason: "budget" },
      { id: "stack", reason: "budget" },
    ]);
    expect(p.refs.map((r) => r.id)).toContain("founder");
    expect(p.refs.map((r) => r.id)).not.toContain("iniciativas");
  });

  it("sem nome utilizável, a saudação não quebra", () => {
    const p = ok(planTouch({ recruiter: rec({ name: "?" }), history: [], now: NOW }));
    expect(p.text.startsWith("Hi, great to connect!")).toBe(true);
  });

  it("em português, quando a conversa é em português", () => {
    const p = ok(planTouch({ recruiter: rec({ language: "pt" }), history: [], now: NOW }));
    expect(p.text).toContain("Olá Maria, que bom conectar!");
    expect(p.issues).toEqual([]);
  });
});

describe("nota do convite", () => {
  it("cabe no limite do LinkedIn em inglês e em português", () => {
    for (const language of ["en", "pt"] as const) {
      const p = ok(planTouch({ recruiter: rec({ status: "invite_pending", language }), history: [], now: NOW }));
      expect(p.kind).toBe("invite_note");
      expect(p.chars).toBeLessThanOrEqual(200);
      expect(p.issues).toEqual([]);
    }
  });

  it("depois de enviada, não repete e espera o aceite", () => {
    const r = planTouch({ recruiter: rec({ status: "invite_pending" }), history: [out("invite_note", daysAgo(1), ["nota_convite"])], now: NOW });
    expect(r).toMatchObject({ ok: false, reason: "awaiting_accept" });
  });

  it("não manda mensagem antes do aceite", () => {
    expect(planTouch({ recruiter: rec({ status: "invite_pending" }), history: [], kind: "first_message", now: NOW })).toMatchObject({ ok: false, reason: "awaiting_accept" });
  });
});

describe("não duplicar: ir acertando", () => {
  const sentFirst = [out("first_message", daysAgo(8), FIRST)];

  it("o follow-up só traz o que é novo, e pouco de cada vez", () => {
    const p = ok(planTouch({ recruiter: rec({ status: "messaged" }), history: sentFirst, now: NOW }));
    expect(p.kind).toBe("followup");
    expect(p.blocks.map((b) => b.id)).toEqual(["iniciativas", "stack"]);
    expect(p.alreadySent).toEqual(expect.arrayContaining(["credenciais", "prova"]));
    expect(p.deferred).toEqual([{ id: "founder", reason: "max_optional" }]);
    for (const sentId of FIRST) expect(p.refs.map((r) => r.id)).not.toContain(sentId);
    expect(p.text).toContain("following up on my earlier message");
    expect(p.text).not.toContain("great to connect");
    expect(p.text).not.toContain("full-time remote engagements");
    expect(p.issues).toEqual([]);
  });

  it("o segundo follow-up continua de onde parou", () => {
    const history = [...sentFirst, out("followup", daysAgo(8), ["iniciativas", "stack"])];
    const p = ok(planTouch({ recruiter: rec({ status: "messaged" }), history, now: NOW }));
    expect(p.blocks.map((b) => b.id)).toEqual(["founder"]);
  });

  it("quando tudo foi dito, avisa que não há nada novo", () => {
    const ids = BLOCKS.filter((b) => b.status === "ready" && b.fingerprints.length).map((b) => b.id);
    const r = planTouch({ recruiter: rec({ status: "replied" }), history: [out("first_message", daysAgo(30), ids)], now: NOW });
    expect(r).toMatchObject({ ok: false, reason: "nothing_new" });
  });

  it("um gancho novo justifica o follow-up mesmo sem bloco novo", () => {
    const ids = BLOCKS.filter((b) => b.status === "ready" && b.fingerprints.length).map((b) => b.id);
    const p = ok(
      planTouch({ recruiter: rec({ status: "replied" }), history: [out("first_message", daysAgo(30), ids)], hook: "Saw the Staff TPM role on your payments team.", now: NOW }),
    );
    expect(p.refs).toEqual([]);
    expect(p.text).toContain("Staff TPM role");
  });

  it("bloco com versão nova volta como atualização; o antigo não", () => {
    const bumped: Block[] = BLOCKS.map((b) => (b.id === "credenciais" ? { ...b, version: 2 } : b));
    const p = ok(planTouch({ recruiter: rec({ status: "messaged" }), history: sentFirst, blocks: bumped, now: NOW }));
    const c = p.blocks.find((b) => b.id === "credenciais");
    expect(c).toMatchObject({ version: 2, updated: true });
  });

  it("bloco pendente nunca entra, nem com --force; confirmado, entra", () => {
    const history = [out("first_message", daysAgo(30), ["abertura", "busca", "prova", "fechamento", "credenciais", "iniciativas", "stack", "founder"])];
    expect(planTouch({ recruiter: rec({ status: "replied" }), history, force: true, now: NOW })).toMatchObject({ ok: false, reason: "nothing_new" });
    const confirmed: Block[] = BLOCKS.map((b) => (b.id === "lideranca" ? { ...b, status: "ready" } : b));
    const p = ok(planTouch({ recruiter: rec({ status: "replied" }), history, blocks: confirmed, now: NOW }));
    expect(p.blocks.map((b) => b.id)).toEqual(["lideranca"]);
  });

  it("a prova no follow-up só aparece se nunca foi enviada", () => {
    const history = [out("first_message", daysAgo(8), ["abertura", "busca", "fechamento"])];
    const p = ok(planTouch({ recruiter: rec({ status: "messaged" }), history, now: NOW }));
    expect(p.blocks.map((b) => b.id)[0]).toBe("prova");
  });
});

describe("cadência", () => {
  const first = out("first_message", daysAgo(3), FIRST);

  it("espera 7 dias entre envios sem resposta e diz a data", () => {
    const r = planTouch({ recruiter: rec({ status: "messaged" }), history: [first], now: NOW });
    expect(r).toMatchObject({ ok: false, reason: "cadence", nextAt: "2026-12-18" });
  });

  it("libera depois de 7 dias", () => {
    const p = planTouch({ recruiter: rec({ status: "messaged" }), history: [out("first_message", daysAgo(7), FIRST)], now: NOW });
    expect(p.ok).toBe(true);
  });

  it("depois de 2 follow-ups sem resposta, para: cold", () => {
    const history = [out("first_message", daysAgo(30), FIRST), out("followup", daysAgo(20), ["iniciativas", "stack"]), out("followup", daysAgo(10), ["founder"])];
    expect(planTouch({ recruiter: rec({ status: "messaged" }), history, now: NOW })).toMatchObject({ ok: false, reason: "cold" });
  });

  it("status cold e closed bloqueiam; --force abre, mas continua sem repetir", () => {
    expect(planTouch({ recruiter: rec({ status: "cold" }), history: [out("first_message", daysAgo(30), FIRST)], now: NOW })).toMatchObject({ reason: "cold" });
    expect(planTouch({ recruiter: rec({ status: "closed" }), history: [], now: NOW })).toMatchObject({ reason: "closed" });
    const p = ok(planTouch({ recruiter: rec({ status: "cold" }), history: [out("first_message", daysAgo(30), FIRST)], force: true, now: NOW }));
    expect(p.refs.map((r) => r.id)).not.toContain("busca");
  });

  it("se o recrutador respondeu depois do meu envio, não há espera", () => {
    const history = [first, inbound(daysAgo(1))];
    const p = planTouch({ recruiter: rec({ status: "messaged" }), history, now: NOW });
    expect(p.ok).toBe(true);
  });

  it("a resposta zera a contagem de follow-ups sem resposta", () => {
    const history = [
      out("first_message", daysAgo(40), FIRST),
      out("followup", daysAgo(30), ["iniciativas"]),
      out("followup", daysAgo(20), ["stack"]),
      inbound(daysAgo(15)),
      out("followup", daysAgo(10), ["founder"]),
    ];
    // Sem a resposta no meio, 3 follow-ups seriam "cold". Com ela, só 1 follow-up conta.
    const withHook = planTouch({ recruiter: rec({ status: "messaged" }), history, hook: "Saw your payments TPM role.", now: NOW });
    expect(withHook.ok).toBe(true);
    const withoutReply = history.filter((t) => t.direction === "out");
    expect(planTouch({ recruiter: rec({ status: "messaged" }), history: withoutReply, hook: "Saw your payments TPM role.", now: NOW })).toMatchObject({ reason: "cold" });
  });
});

describe("conferência do texto", () => {
  const base = { maxChars: 900 };

  it("pega os problemas da mensagem original: ** sobrando e headline fora do padrão", () => {
    const issues = checkOutgoing("AI-driven development**\nAgentic Technical Project Manager", base);
    expect(issues.join("\n")).toContain("markdown_artifact");
    expect(issues.join("\n")).toContain("headline");
  });

  it("número de equipe não passa enquanto o bloco de liderança estiver pendente", () => {
    expect(checkOutgoing("I led 30+ engineers and 4 squads.", base).join("\n")).toContain("team_figure_unconfirmed");
  });

  it("guard do perfil: ferramenta fora do CV reprova o gancho", () => {
    const p = ok(planTouch({ recruiter: rec(), history: [], hook: "I have shipped Rust services at scale.", now: NOW }));
    expect(p.issues.join("\n")).toContain("guard:");
  });

  it("política privada entra como conferência extra", () => {
    const p = ok(planTouch({ recruiter: rec(), history: [], extraCheck: () => ["internal_term"], now: NOW }));
    expect(p.issues).toContain("policy: internal_term");
  });

  it("acusa texto acima do limite", () => {
    expect(checkOutgoing("x".repeat(201), { maxChars: 200 }).join("\n")).toContain("too_long");
  });
});

/** A mensagem que já foi enviada à mão (com os mesmos defeitos): o ledger precisa reconhecê-la. */
const ORIGINAL = `Hi, great to connect!

I'm Wesley Silva, an Applied AI Engineer & TPM, based in Brazil and exploring international, full-time remote opportunities.

14+ years in tech | 20+ projects delivered | 30+ engineers managed | 4 squads led simultaneously.

My experience spans Payments, HR, Legal, Billing, Customer Care, and global 24/7 operations, including collaboration with teams in India.

- Cloud Migration (M&A): Cloud infrastructure migration supporting mergers and acquisitions.
- Data Migration: Complex data migration initiatives in regulated payment environments.
- PCI Cybersecurity: Security and compliance initiatives aligned with PCI requirements.

I combine technical leadership with hands-on AI Engineering, Java, Angular, SRE, Data Engineering, and AI-driven development** to help high-performing global teams deliver measurable business outcomes.

I'm seeking full-time remote engagements lasting 1-3 years, where I can contribute to complex technology transformations and deliver lasting business impact.

I'd be happy to explore opportunities or exchange ideas!

https://wesleyzilva.github.io/portfolio/`;

describe("reconhecer o que já foi enviado", () => {
  it("identifica os blocos da mensagem original", () => {
    expect(detectBlocks(ORIGINAL).map((b) => b.id)).toEqual(["abertura", "credenciais", "iniciativas", "lideranca", "stack", "busca", "prova", "fechamento"]);
  });

  it("depois de enviar a original, o próximo toque não repete nada dela", () => {
    const history = [{ direction: "out" as const, kind: "first_message", sentAt: daysAgo(10), blocks: detectBlocks(ORIGINAL) }];
    const p = ok(planTouch({ recruiter: rec({ status: "messaged" }), history, now: NOW }));
    expect(p.blocks.map((b) => b.id)).toEqual(["founder"]);
  });

  it("reconhece o mesmo conteúdo em português", () => {
    const pt = BLOCKS.find((b) => b.id === "iniciativas")!.text.pt;
    expect(detectBlocks(pt).map((b) => b.id)).toEqual(["iniciativas"]);
  });

  it("todo bloco enviável é reconhecido pelo próprio texto, em EN e PT (fingerprints não envelhecem)", () => {
    for (const b of BLOCKS.filter((x) => x.fingerprints.length)) {
      for (const lang of ["en", "pt"] as const) {
        const text = b.text[lang].replaceAll("{name}", "").replaceAll("{url}", "https://wesleyzilva.github.io/portfolio/?x=1#askToTPM");
        expect(detectBlocks(text).map((d) => d.id), `${b.id}/${lang}`).toContain(b.id);
      }
    }
  });
});

describe("CSV do export do LinkedIn", () => {
  it("lê aspas, vírgulas, quebras de linha, CRLF e BOM", () => {
    const rows = parseCsv('﻿a,b,c\r\n1,"x, y","linha 1\nlinha ""2"""\r\n');
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["1", "x, y", 'linha 1\nlinha "2"'],
    ]);
  });

  it("Connections.csv: ignora o aviso antes do cabeçalho", () => {
    const csv = `Notes:\n"When exporting your connection data, you may notice..."\n\nFirst Name,Last Name,URL,Email Address,Company,Position,Connected On\nAna,Lima,https://www.linkedin.com/in/ana-lima/,,Acme,Senior Technical Recruiter,14 Nov 2026\nBruno,Reis,https://www.linkedin.com/in/bruno-reis,,Beta,Engineer,10 Nov 2026\n`;
    const conns = parseConnections(csv);
    expect(conns.map((c) => c.url)).toEqual(["linkedin.com/in/ana-lima", "linkedin.com/in/bruno-reis"]);
    expect([...recruiterUrlsFromConnections(conns)]).toEqual(["linkedin.com/in/ana-lima"]);
    expect(parseTable("x,y\n1,2", ["z"])).toEqual([]);
  });

  it("datas do export", () => {
    expect(parseExportDate("2026-12-01 13:22:11 UTC")).toBe("2026-12-01T13:22:11.000Z");
    expect(parseExportDate("lixo")).toBeNull();
  });
});

describe("importação do histórico", () => {
  const H = "CONVERSATION ID,CONVERSATION TITLE,FROM,SENDER PROFILE URL,TO,RECIPIENT PROFILE URLS,DATE,SUBJECT,CONTENT,FOLDER";
  const q = (s: string) => `"${s.replaceAll('"', '""')}"`;
  const line = (conv: string, from: string, fromUrl: string, to: string, toUrls: string, date: string, content: string) =>
    [conv, "", from, fromUrl, to, toUrls, date, "", q(content), "INBOX"].join(",");

  const csv = [
    H,
    line("c1", "Wesley Silva", "https://www.linkedin.com/in/wesley-me", "Ana Lima", "https://www.linkedin.com/in/ana-lima", "2026-11-20 10:00:00 UTC", ORIGINAL),
    line("c1", "Ana Lima", "https://www.linkedin.com/in/ana-lima", "Wesley Silva", "https://www.linkedin.com/in/wesley-me", "2026-11-21 09:00:00 UTC", "Thanks Wesley, sending your CV to the team."),
    line("c2", "Wesley Silva", "https://www.linkedin.com/in/wesley-me", "Bruno Reis", "https://www.linkedin.com/in/bruno-reis", "2026-11-22 10:00:00 UTC", "Olá Bruno, tudo bem? Estou procurando uma vaga remota para trabalhar com tecnologia e queria conversar com você sobre a empresa."),
    line("c3", "Wesley Silva", "https://www.linkedin.com/in/wesley-me", "Grupo", "https://www.linkedin.com/in/ana-lima https://www.linkedin.com/in/bruno-reis", "2026-11-23 10:00:00 UTC", "Mensagem em grupo"),
    line("c4", "Wesley Silva", "https://www.linkedin.com/in/wesley-me", "Carla Dias", "https://www.linkedin.com/in/carla-dias", "dia sem data", "Olá Carla"),
  ].join("\n");

  const me = { names: ["Wesley Silva", "Wesley Gomes da Silva"] };

  it("por padrão só importa quem já foi cadastrado, com os blocos reconhecidos", () => {
    const plan = planImport(csv, { me, knownUrls: new Set(["linkedin.com/in/ana-lima"]) });
    expect(plan.entries).toHaveLength(1);
    const ana = plan.entries[0]!;
    expect(ana.touches.map((t) => [t.direction, t.kind])).toEqual([
      ["out", "first_message"],
      ["in", "reply"],
    ]);
    expect(ana.touches[0]!.blocks.map((b) => b.id)).toContain("iniciativas");
    expect(ana.touches[1]!.body).toBeUndefined();
    expect(ana.touches[1]!.blocks).toEqual([]);
    expect(ana.language).toBe("en");
    expect(plan.skipped).toMatchObject({ groupMessages: 1, filteredOut: 1, badDate: 1 });
  });

  it("--all com filtro de recrutadores ignora quem não é recrutador", () => {
    const plan = planImport(csv, { me, includeAll: true, recruiterUrls: new Set(["linkedin.com/in/ana-lima"]) });
    expect(plan.entries.map((e) => e.url)).toEqual(["linkedin.com/in/ana-lima"]);
  });

  it("--all sem filtro importa os dois e detecta o idioma", () => {
    const plan = planImport(csv, { me, includeAll: true });
    expect(plan.entries.map((e) => e.url).sort()).toEqual(["linkedin.com/in/ana-lima", "linkedin.com/in/bruno-reis"]);
    expect(plan.entries.find((e) => e.url.endsWith("bruno-reis"))!.language).toBe("pt");
  });

  it("o hash é estável: importar duas vezes gera os mesmos hashes", () => {
    const a = planImport(csv, { me, includeAll: true }).entries.flatMap((e) => e.touches.map((t) => t.contentHash));
    const b = planImport(csv, { me, includeAll: true }).entries.flatMap((e) => e.touches.map((t) => t.contentHash));
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
  });
});
