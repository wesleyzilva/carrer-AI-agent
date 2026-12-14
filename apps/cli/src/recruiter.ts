import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "commander";
import { PROFILE, type PrivatePolicy } from "@career/config";
import { RECRUITER_STATUSES, outgoingProblems, type OutreachLang, type RecruiterStatus, type TouchKind } from "@career/core";
import { type OutreachRepos } from "@career/db";
import {
  BLOCKS,
  detectBlocks,
  limitsFromEnv,
  parseConnections,
  planImport,
  planTouch,
  recruiterUrlsFromConnections,
  type TouchRecord,
} from "@career/outreach";
import { printTable } from "./format.js";

interface Deps {
  outreach: () => OutreachRepos;
  policy: () => PrivatePolicy;
}

const KINDS: readonly TouchKind[] = ["invite_note", "first_message", "followup"];

/** Erro de uso: o catch final do main.ts registra a mensagem e define o código de saída. */
const fail = (msg: string): never => {
  throw new Error(msg);
};

function parseAt(v: string | undefined): string {
  if (!v) return new Date().toISOString();
  const t = Date.parse(v);
  if (Number.isNaN(t)) return fail(`Data inválida: ${v} (use YYYY-MM-DD ou ISO)`);
  return new Date(t).toISOString();
}

const asStatus = (v: string): RecruiterStatus => (RECRUITER_STATUSES.includes(v as RecruiterStatus) ? (v as RecruiterStatus) : fail(`Status inválido: ${v}. Use: ${RECRUITER_STATUSES.join(", ")}`));
const asKind = (v: string | undefined): TouchKind | undefined => (v === undefined ? undefined : KINDS.includes(v as TouchKind) ? (v as TouchKind) : fail(`Tipo inválido: ${v}. Use: ${KINDS.join(", ")}`));
const asLang = (v: string | undefined): OutreachLang | undefined => (v === undefined ? undefined : v === "en" || v === "pt" ? v : fail(`Idioma inválido: ${v}. Use en ou pt`));

const toRecords = (rows: ReturnType<OutreachRepos["history"]>): TouchRecord[] =>
  rows.map((t) => ({
    direction: t.direction as "out" | "in",
    kind: t.kind,
    sentAt: t.sentAt ?? t.createdAt,
    blocks: (JSON.parse(t.blocksJson) as { id: string; version: number }[]) ?? [],
  }));

/** Acha um arquivo do export por nome, sem diferenciar maiúsculas, dentro de uma pasta. */
function findExportFile(dir: string, name: string): string | null {
  const hit = readdirSync(dir).find((f) => f.toLowerCase() === name.toLowerCase());
  return hit ? join(dir, hit) : null;
}

/**
 * Comandos `career recruiter ...`: relacionamento com recrutadores no LinkedIn.
 * Prepara, confere e registra. O envio é sempre seu: convite e mensagem no LinkedIn ficam com a
 * pessoa (docs/GUARDRAILS.md), e nada aqui abre o LinkedIn nem lê a caixa de entrada.
 */
export function registerRecruiterCommands(program: Command, deps: Deps) {
  const rec = program.command("recruiter").description("Relacionamento com recrutadores no LinkedIn: o que já foi dito e o próximo toque (envio manual)");
  const limits = () => limitsFromEnv(process.env);

  rec
    .command("add")
    .description("Cadastra um recrutador (padrão: já conectado; --invite se ainda vai convidar)")
    .requiredOption("--url <linkedin>", "URL do perfil (linkedin.com/in/...)")
    .requiredOption("-n, --name <name>", "nome completo")
    .option("-c, --company <company>")
    .option("-l, --lang <lang>", "idioma da conversa: en | pt", "en")
    .option("--invite", "ainda não conectado: o primeiro toque é a nota do convite")
    .option("--connected-on <date>", "data da conexão")
    .action((o: { url: string; name: string; company?: string; lang: string; invite?: boolean; connectedOn?: string }) => {
      const { recruiter, created } = deps.outreach().addRecruiter({
        name: o.name,
        linkedinUrl: o.url,
        company: o.company,
        language: asLang(o.lang),
        status: o.invite ? "invite_pending" : "connected",
        connectedOn: o.connectedOn,
      });
      console.log(`${created ? "cadastrado" : "já existia"}: #${recruiter.id} ${recruiter.name} · ${recruiter.status} · utm_content=${recruiter.slug}`);
    });

  rec
    .command("list")
    .description("Lista recrutadores")
    .option("--status <status>")
    .option("--limit <n>", "limite", (v) => Number(v), 50)
    .action((o: { status?: string; limit: number }) => {
      const repo = deps.outreach();
      const rows = repo.listRecruiters({ status: o.status ? asStatus(o.status) : undefined, limit: o.limit }).map((r) => {
        const h = repo.history(r.id).filter((t) => t.direction === "out");
        return { id: r.id, nome: r.name, empresa: r.company ?? "", status: r.status, idioma: r.language, envios: h.length, ultimo: (h.at(-1)?.sentAt ?? "").slice(0, 10) };
      });
      printTable(rows);
    });

  rec
    .command("blocks")
    .description("Blocos de mensagem, versões e o que está pendente")
    .action(() => {
      printTable(
        BLOCKS.map((b) => ({
          bloco: b.id,
          v: b.version,
          status: b.status,
          usado_em: Object.entries(b.use).map(([k, r]) => `${k}:${r}`).join(" "),
        })),
      );
      for (const b of BLOCKS.filter((x) => x.status === "pending")) console.log(`\npendente ${b.id}: ${b.pendingReason}`);
    });

  rec
    .command("show <id>")
    .description("Histórico do recrutador: o que já foi enviado e o que ainda dá para dizer")
    .action((idArg: string) => {
      const repo = deps.outreach();
      const r = repo.getRecruiter(Number(idArg)) ?? fail(`Recrutador ${idArg} não encontrado.`);
      console.log(`#${r.id} ${r.name}${r.company ? ` · ${r.company}` : ""} · ${r.status} · ${r.language} · ${r.linkedinUrl} · utm_content=${r.slug}`);
      const rows = repo.history(r.id);
      for (const t of rows) {
        const blocks = (JSON.parse(t.blocksJson) as { id: string; version: number }[]).map((b) => `${b.id}.v${b.version}`).join(", ");
        console.log(`  ${(t.sentAt ?? "").slice(0, 10)} ${t.direction === "out" ? "→" : "←"} ${t.kind}${t.imported ? " (importado)" : ""}${blocks ? ` · ${blocks}` : ""}`);
      }
      if (!rows.length) console.log("  (nenhum toque registrado)");
      const preview = planTouch({ recruiter: { name: r.name, slug: r.slug, language: r.language as OutreachLang, status: r.status as RecruiterStatus }, history: toRecords(rows), limits: limits(), portfolioUrl: process.env["PORTFOLIO_URL"] });
      console.log(preview.ok ? `próximo: ${preview.kind}, novo = ${preview.blocks.map((b) => b.id).join(", ")}` : `próximo: ${preview.reason}: ${preview.message}`);
    });

  rec
    .command("next <id>")
    .description("Monta o próximo toque sem repetir o que já foi enviado e salva como rascunho")
    .option("--kind <kind>", "invite_note | first_message | followup (padrão: pelo histórico)")
    .option("--hook <text>", "1-2 frases sobre a vaga ou a empresa")
    .option("--force", "ignora cadência, cold e closed (nunca ignora o que já foi enviado)")
    .option("--json", "saída JSON")
    .action((idArg: string, o: { kind?: string; hook?: string; force?: boolean; json?: boolean }) => {
      const repo = deps.outreach();
      const r = repo.getRecruiter(Number(idArg)) ?? fail(`Recrutador ${idArg} não encontrado.`);
      const plan = planTouch({
        recruiter: { name: r.name, slug: r.slug, language: r.language as OutreachLang, status: r.status as RecruiterStatus },
        history: toRecords(repo.history(r.id)),
        kind: asKind(o.kind),
        hook: o.hook,
        force: o.force,
        limits: limits(),
        portfolioUrl: process.env["PORTFOLIO_URL"],
        extraCheck: (text) => outgoingProblems(text, deps.policy()),
      });
      if (o.json) {
        console.log(JSON.stringify(plan, null, 2));
        if (!plan.ok) process.exitCode = 1;
        return;
      }
      if (!plan.ok) {
        console.log(`#${r.id} ${r.name}: sem toque agora (${plan.reason}). ${plan.message}`);
        process.exitCode = 1;
        return;
      }
      repo.saveDraft(r.id, { kind: plan.kind, blocks: plan.refs, body: plan.text, utmContent: r.slug });
      console.log(`#${r.id} ${r.name} · ${plan.kind} · ${plan.chars}/${plan.maxChars} caracteres\n`);
      console.log("-----");
      console.log(plan.text);
      console.log("-----\n");
      console.log(`novo neste toque: ${plan.blocks.map((b) => `${b.id}${b.updated ? " (atualizado)" : ""}`).join(", ") || "só o gancho"}`);
      console.log(`já enviado antes: ${plan.alreadySent.join(", ") || "-"}`);
      if (plan.deferred.length) console.log(`fica para depois: ${plan.deferred.map((d) => `${d.id} (${d.reason === "budget" ? "não coube" : "teto de blocos novos"})`).join(", ")}`);
      for (const p of plan.pending) console.log(`pendente, não usado: ${p.id}: ${p.reason}`);
      for (const n of plan.notes) console.log(`aviso: ${n}`);
      if (plan.issues.length) {
        console.log("\nCORRIJA ANTES DE ENVIAR:");
        for (const i of plan.issues) console.log(`  - ${i}`);
        process.exitCode = 1;
      } else console.log("\nconferência ok.");
      console.log(`rascunho salvo. Envie você mesmo no LinkedIn e depois rode: pnpm career recruiter sent ${r.id}`);
    });

  rec
    .command("sent <id>")
    .description("Registra o envio do rascunho (ou de um texto editado, com --text-file)")
    .option("--text-file <file>", "texto que de fato foi enviado, se você editou; os blocos são reconhecidos nele")
    .option("--at <date>", "quando foi enviado (padrão: agora)")
    .option("--kind <kind>", "necessário só sem rascunho")
    .action((idArg: string, o: { textFile?: string; at?: string; kind?: string }) => {
      const repo = deps.outreach();
      const r = repo.getRecruiter(Number(idArg)) ?? fail(`Recrutador ${idArg} não encontrado.`);
      const draft = repo.latestDraft(r.id);
      const sentAt = parseAt(o.at);
      let body: string;
      let blocks: { id: string; version: number }[];
      if (o.textFile) {
        body = readFileSync(o.textFile, "utf8").trim();
        blocks = detectBlocks(body);
      } else {
        if (!draft) return fail(`Não há rascunho para #${r.id}. Rode "recruiter next ${r.id}" ou use --text-file.`);
        body = draft.body ?? "";
        blocks = JSON.parse(draft.blocksJson) as { id: string; version: number }[];
      }
      if (draft) {
        repo.confirmDraft(draft.id, { sentAt, blocks, body });
      } else {
        const kind = asKind(o.kind) ?? fail("Sem rascunho: informe --kind.");
        repo.recordTouch(r.id, { direction: "out", kind, sentAt, blocks, body, utmContent: r.slug });
      }
      console.log(`registrado: #${r.id} ${r.name} · ${sentAt.slice(0, 10)} · blocos ${blocks.map((b) => b.id).join(", ") || "(nenhum reconhecido)"} · status ${repo.getRecruiter(r.id)?.status}`);
    });

  rec
    .command("reply <id>")
    .description("Registra que o recrutador respondeu (só a data, nunca o texto)")
    .option("--at <date>")
    .option("--status <status>", "ex.: in_conversation")
    .action((idArg: string, o: { at?: string; status?: string }) => {
      const repo = deps.outreach();
      const r = repo.getRecruiter(Number(idArg)) ?? fail(`Recrutador ${idArg} não encontrado.`);
      repo.recordTouch(r.id, { direction: "in", kind: "reply", sentAt: parseAt(o.at) });
      if (o.status) repo.setStatus(r.id, asStatus(o.status));
      console.log(`resposta registrada: #${r.id} ${r.name} · status ${repo.getRecruiter(r.id)?.status}`);
    });

  rec
    .command("status <id> <status>")
    .description(`Muda o status: ${RECRUITER_STATUSES.join(" | ")}`)
    .action((idArg: string, status: string) => {
      const repo = deps.outreach();
      const r = repo.getRecruiter(Number(idArg)) ?? fail(`Recrutador ${idArg} não encontrado.`);
      repo.setStatus(r.id, asStatus(status));
      console.log(`#${r.id} ${r.name}: ${r.status} → ${status}`);
    });

  rec
    .command("import <path>")
    .description("Carrega o histórico do export oficial do LinkedIn (pasta com messages.csv, ou o próprio arquivo)")
    .option("--me <names>", "seus nomes no LinkedIn, separados por vírgula", `${PROFILE.name},Wesley Silva`)
    .option("--me-url <urls>", "URLs do seu perfil, separadas por vírgula")
    .option("--all", "importa também quem não foi cadastrado com `recruiter add`")
    .option("--recruiters-only", "com --all: só quem tem cargo de recrutamento no Connections.csv")
    .option("--dry-run", "só mostra o que seria importado")
    .action((path: string, o: { me: string; meUrl?: string; all?: boolean; recruitersOnly?: boolean; dryRun?: boolean }) => {
      const repo = deps.outreach();
      const isDir = existsSync(path) && statSync(path).isDirectory();
      const messagesFile = isDir ? findExportFile(path, "messages.csv") : path;
      if (!messagesFile || !existsSync(messagesFile)) return fail(`messages.csv não encontrado em ${path}`);
      const connectionsFile = isDir ? findExportFile(path, "Connections.csv") : null;
      const connections = connectionsFile ? parseConnections(readFileSync(connectionsFile, "utf8")) : [];
      if (o.recruitersOnly && !connections.length) return fail("--recruiters-only precisa do Connections.csv na mesma pasta.");

      const known = new Set(repo.listRecruiters({ limit: 5000 }).map((x) => x.linkedinUrl));
      const plan = planImport(
        readFileSync(messagesFile, "utf8"),
        {
          me: { names: o.me.split(",").map((s) => s.trim()).filter(Boolean), urls: (o.meUrl ?? "").split(",").map((s) => s.trim()).filter(Boolean) },
          knownUrls: known,
          includeAll: o.all,
          recruiterUrls: o.all && o.recruitersOnly ? recruiterUrlsFromConnections(connections) : undefined,
        },
        connections,
      );

      let touches = 0;
      let created = 0;
      for (const e of plan.entries) {
        if (o.dryRun) {
          const blocks = [...new Set(e.touches.flatMap((t) => t.blocks.map((b) => b.id)))];
          console.log(`${known.has(e.url) ? "  " : "+ "}${e.name} · ${e.url} · ${e.touches.length} toques · blocos: ${blocks.join(", ") || "-"}`);
          continue;
        }
        const { recruiter, created: isNew } = repo.addRecruiter({ name: e.name, linkedinUrl: e.url, company: e.company || undefined, language: e.language, source: "import" });
        if (isNew) created++;
        for (const t of e.touches) {
          const row = repo.recordTouch(recruiter.id, { direction: t.direction, kind: t.kind, sentAt: t.sentAt, blocks: t.blocks, body: t.body, contentHash: t.contentHash, imported: true });
          if (row) touches++;
        }
        repo.reconcileStatus(recruiter.id);
      }
      const s = plan.skipped;
      console.log(
        `${o.dryRun ? "simulação: " : ""}${plan.entries.length} recrutadores${o.dryRun ? "" : ` (${created} novos), ${touches} toques novos`} · ignoradas: ${s.filteredOut} fora do filtro, ${s.groupMessages} em grupo, ${s.notMine} sem perfil, ${s.badDate} sem data`,
      );
      if (!plan.entries.length && !o.all) console.log("dica: cadastre quem importar com `recruiter add`, ou use --all --recruiters-only.");
    });
}
