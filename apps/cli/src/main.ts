#!/usr/bin/env tsx
import { Command } from "commander";
import { readFileSync } from "node:fs";
import { canSubmit, checkAnswers, checkJob, compensationRates, enrichJob, publicDecision, type RawJob } from "@career/core";
import { atsBody, atsUrl, checkBoards, discover, makeFetchJson } from "@career/discovery";
import { makeOutreachRepos, makeRepos, openDb, type Job, type JobStatus } from "@career/db";
import { AnswerEngine, checkOllama, generateCoverLetter, type JobContext } from "@career/llm";
import { log } from "@career/logger";
import {
  ATS_BOARDS,
  DISCOVERY_QUERIES,
  DISCOVERY_SOURCES,
  DOCUMENTED_ATS,
  HUMAN_ONLY_ACTIONS,
  NETWORK_LIMITS,
  SOURCE_REGISTRY,
  SOURCES,
  loadPrivatePolicy,
  type ApplyMode,
  type AtsBoard,
  type AtsKind,
  type DiscoverySourceId,
  type PersonaId,
  type SiteId,
} from "@career/config";
import { fillFormAction, loginAction, profileSyncAction, readInventory, signupAction, teachCandidates } from "@career/browser";
import { createInterface } from "node:readline/promises";
import { printGuard, printJob, printTable } from "./format.js";
import { registerRecruiterCommands } from "./recruiter.js";

// Carrega .env da raiz sem dependência externa.
import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile?.(".env");

const program = new Command();
program.name("career").description("CareerAI Agent: descobre, pontua e prepara candidaturas (local-first).").version("0.1.0");

const repos = () => makeRepos(openDb());
// Pisos, pretensão e bloqueios privados: só do .env (GUARD_*). Ver docs/GUARDRAILS.md.
const policy = () => loadPrivatePolicy(process.env);
const SITE_IDS: SiteId[] = ["gupy", "linkedin", "indeed", "glassdoor"];
/** Vaga salva → entrada dos guardrails, com o salário que o núcleo já extraiu. */
const guardInput = (j: Job) => ({
  title: j.title,
  company: j.companyName,
  url: j.url,
  location: j.location,
  description: j.description,
  salaryText: j.salaryMin
    ? `${j.currency === "unknown" ? "" : j.currency} ${j.salaryMin}${j.salaryMax && j.salaryMax !== j.salaryMin ? `-${j.salaryMax}` : ""}${j.salaryPeriod === "unknown" ? "" : ` per ${j.salaryPeriod}`}`.trim()
    : undefined,
});

program
  .command("doctor")
  .description("Verifica banco, Ollama e modelos")
  .action(async () => {
    const r = repos();
    const s = r.stats();
    console.log(`DB ok: ${s.total} vagas, ${s.applied} candidaturas`);
    const o = await checkOllama();
    console.log(o.ok ? `Ollama ok: ${o.models.join(", ")}` : `Ollama: ${o.error}`);
    console.log(`Fontes configuradas: ${SOURCES.map((x) => `${x.id}(${x.applyMode})`).join(", ")}`);
  });

program
  .command("ingest <file>")
  .description("Importa vagas de um JSON (array de RawJob) e pontua. Nunca reprocessa a mesma vaga.")
  .option("--source <name>", "nome da fonte, se o JSON não trouxer")
  .action((file: string, opts: { source?: string }) => {
    const raw = JSON.parse(readFileSync(file, "utf8")) as RawJob[];
    const r = repos();
    let created = 0, dupes = 0, skipped = 0;
    const started = Date.now();
    for (const item of raw) {
      if (!item.title || !item.company || !item.url) { skipped++; continue; }
      const enriched = enrichJob({ ...item, source: item.source ?? opts.source });
      const res = r.upsertJob(enriched);
      if (res.created) created++; else dupes++;
      log.info({
        action: res.created ? "job.discovered" : "job.duplicate",
        company: enriched.companyMatch.name,
        role: enriched.title,
        country: enriched.companyMatch.international ? "INTL" : "BR",
        salary: enriched.salary.min ? `${enriched.salary.currency} ${enriched.salary.min}-${enriched.salary.max}` : undefined,
        score: enriched.score,
        language: enriched.language,
        persona: enriched.persona,
        decision: enriched.decision,
      });
    }
    r.logEvent("ingest", { file, created, dupes, skipped }, { durationMs: Date.now() - started });
    console.log(`novas: ${created} · duplicadas: ${dupes} · ignoradas: ${skipped}`);
  });

program
  .command("score")
  .description("Pontua uma vaga ad hoc sem salvar")
  .requiredOption("-t, --title <title>")
  .requiredOption("-c, --company <company>")
  .option("-u, --url <url>", "URL", "https://example.com/job")
  .option("-l, --location <location>")
  .option("-s, --salary <text>")
  .option("-d, --description <text>")
  .option("--json", "saída JSON")
  .action((o: { title: string; company: string; url: string; location?: string; salary?: string; description?: string; json?: boolean }) => {
    const e = enrichJob({ title: o.title, company: o.company, url: o.url, location: o.location, salaryText: o.salary, description: o.description });
    const guard = checkJob({ title: o.title, company: o.company, url: o.url, location: o.location, salaryText: o.salary, description: o.description }, policy());
    if (o.json) { console.log(JSON.stringify(e, null, 2)); return; }
    printJob(e);
    printGuard(guard);
  });

program
  .command("list")
  .description("Lista vagas por score")
  .option("--status <status>", "DISCOVERED | REVIEW | APPLIED | INTERVIEW | OFFER | REJECTED")
  .option("--min <score>", "score mínimo", (v) => Number(v))
  .option("--limit <n>", "limite", (v) => Number(v), 30)
  .action((o: { status?: JobStatus; min?: number; limit: number }) => {
    const rows = repos().listJobs({ status: o.status, minScore: o.min, limit: o.limit });
    printTable(rows.map((j) => ({ id: j.id, score: j.score, decision: j.decision, status: j.status, company: j.companyName, title: j.title.slice(0, 48), model: j.workModel, lang: j.language, persona: j.persona })));
  });

program
  .command("show <id>")
  .description("Detalhes de uma vaga")
  .action((id: string) => {
    const j = repos().getJob(Number(id));
    if (!j) { console.error("vaga não encontrada"); process.exitCode = 1; return; }
    console.log(JSON.stringify({ ...j, skills: JSON.parse(j.skillsJson), breakdown: JSON.parse(j.breakdownJson) }, null, 2));
  });

program
  .command("status <id> <status>")
  .description("Atualiza status manualmente (REVIEW → DISCOVERED para aprovar, etc.)")
  .action((id: string, status: JobStatus) => {
    repos().setJobStatus(Number(id), status);
    console.log("ok");
  });

program
  .command("cover-letter <id>")
  .description("Gera (ou lê do cache) a cover letter da vaga via Ollama")
  .option("--persona <id>")
  .option("--force", "ignora cache")
  .action(async (id: string, o: { persona?: string; force?: boolean }) => {
    const r = repos();
    const j = r.getJob(Number(id));
    if (!j) { console.error("vaga não encontrada"); process.exitCode = 1; return; }
    const res = await generateCoverLetter(r, j, { persona: o.persona as never, force: o.force });
    console.log(res.content);
    console.log(`\n--- ${res.cached ? "cache" : res.model} · guard: ${res.guard.ok ? "ok" : res.guard.issues.join("; ")} · doc #${res.id}`);
  });

program
  .command("answer <id> <question>")
  .description("Resolve uma pergunta de formulário para a vaga (perfil → banco → Ollama)")
  .option("--options <csv>", "opções separadas por vírgula")
  .option("--no-llm", "não usar Ollama")
  .action(async (id: string, question: string, o: { options?: string; llm: boolean }) => {
    const r = repos();
    const j = r.getJob(Number(id));
    if (!j) { console.error("vaga não encontrada"); process.exitCode = 1; return; }
    const engine = new AnswerEngine(r, { allowLlm: o.llm });
    const res = await engine.resolve(
      { label: question, options: o.options?.split(",").map((s) => s.trim()), type: o.options ? "select" : "textarea" },
      { jobId: j.id, title: j.title, company: j.companyName, description: j.description ?? undefined, language: j.language as never, persona: j.persona as never },
    );
    console.log(JSON.stringify(res, null, 2));
  });

program
  .command("approve-answer <question> <answer>")
  .description("Grava uma resposta humana aprovada no banco de respostas")
  .option("--lang <pt|en>", "idioma", "en")
  .action((question: string, answer: string, o: { lang: "pt" | "en" }) => {
    new AnswerEngine(repos()).approveHuman(question, answer, o.lang);
    console.log("ok");
  });

program
  .command("answers")
  .description("Lista o banco de respostas")
  .option("--status <s>", "needs_review | approved")
  .action((o: { status?: string }) => {
    printTable(repos().listAnswers(o.status).map((a) => ({ id: a.id, status: a.status, source: a.source, uses: a.useCount, q: a.questionNorm.slice(0, 50), a: a.answer.slice(0, 50) })));
  });

program
  .command("apply <id>")
  .description("Registra candidatura (manual/assistida) com todas as proteções de duplicidade")
  .option("--mode <mode>", "DRY_RUN | ASSISTED | AUTO", "ASSISTED")
  .option("--notes <text>")
  .option("--reviewed", "você conferiu os pontos em revisão dos guardrails")
  .action((id: string, o: { mode: string; notes?: string; reviewed?: boolean }) => {
    const r = repos();
    const j = r.getJob(Number(id));
    if (!j) { console.error("vaga não encontrada"); process.exitCode = 1; return; }
    const check = r.canApply(j);
    if (!check.ok) { console.error(`bloqueado: ${check.reason}`); process.exitCode = 1; return; }
    const guard = checkJob(guardInput(j), policy(), r.applicationHistory());
    printGuard(guard);
    if (guard.status === "block") { console.error("bloqueado pelos guardrails"); process.exitCode = 1; return; }
    if (guard.status === "review" && !o.reviewed) { console.error("confira os pontos acima e repita com --reviewed"); process.exitCode = 1; return; }
    const site = SITE_IDS.find((s) => s === j.source);
    if (o.mode === "AUTO" && (!site || !canSubmit(guard, site, "AUTO"))) {
      console.error(`AUTO não permitido aqui. Fica com você: ${HUMAN_ONLY_ACTIONS[0]}`);
      process.exitCode = 1;
      return;
    }
    const app = r.recordApplication(j, { persona: j.persona, mode: o.mode, notes: o.notes });
    r.logEvent("application.recorded", { mode: o.mode }, { jobId: j.id });
    log.info({ action: "application.recorded", company: j.companyName, role: j.title, persona: j.persona, score: j.score });
    console.log(`candidatura #${app.id} registrada (${o.mode})`);
  });

program
  .command("fill <id>")
  .description("Abre o formulário da vaga (Greenhouse, Lever, Ashby), preenche com perfil, banco de respostas e IA, e tira screenshot. NÃO envia (fase 1: só DRY_RUN)")
  .option("--reviewed", "você conferiu os pontos em revisão dos guardrails")
  .option("--headless", "sem janela (use no Codespaces)")
  .option("--no-llm", "não usa o Ollama: texto livre vira pendência para você")
  .action(async (id: string, o: { reviewed?: boolean; headless?: boolean; llm?: boolean }) => {
    const r = repos();
    const j = r.getJob(Number(id));
    if (!j) { console.error("vaga não encontrada"); process.exitCode = 1; return; }
    const can = r.canApply(j);
    if (!can.ok) { console.error(`bloqueado: ${can.reason}`); process.exitCode = 1; return; }
    const guard = checkJob(guardInput(j), policy(), r.applicationHistory());
    printGuard(guard);
    if (guard.status === "block") { console.error("bloqueado pelos guardrails"); process.exitCode = 1; return; }
    if (guard.status === "review" && !o.reviewed) { console.error("confira os pontos acima e repita com --reviewed"); process.exitCode = 1; return; }

    const lang = j.language === "pt" ? "pt" : "en";
    const engine = new AnswerEngine(r, { allowLlm: o.llm !== false });
    const ctx: JobContext = { jobId: j.id, title: j.title, company: j.companyName, description: j.description ?? undefined, language: lang, persona: j.persona as PersonaId };
    const report = await fillFormAction(r, { id: j.id, url: j.url, company: j.companyName, title: j.title, language: lang }, {
      resolve: (q) => engine.resolve(q, ctx),
      check: (answers) => checkAnswers(answers, policy(), { engagement: guard.engagement }).map((v) => ({ field: v.field, detail: v.detail })),
      cvPath: process.env[lang === "pt" ? "CV_PDF_PT" : "CV_PDF_EN"],
      headless: o.headless,
    });

    console.log(`\n${report.site} · ${report.mode} · run #${report.runId} · ${report.url}`);
    if (report.outcome === "BLOCKED") {
      console.log(`BLOQUEADO (${report.blockReason}). Veja: pnpm career timeline ${report.runId}`);
      process.exitCode = 2;
      return;
    }
    printTable((report.plan?.fields ?? []).map((p) => ({
      campo: p.field.label.slice(0, 48),
      tipo: p.field.kind,
      obrig: p.field.required ? "sim" : "",
      acao: p.action,
      resolvido_por: p.resolver,
      conf: p.confidence ? p.confidence.toFixed(2) : "",
      nota: (p.reason ?? (p.needsReview ? "revisar" : "")).slice(0, 40),
    })));
    console.log(`\n${report.outcome}: ${report.fill?.filled ?? 0} preenchidos, ${report.plan?.pending.length ?? 0} obrigatórios pendentes, ${report.plan?.toReview.length ?? 0} para revisar, ${report.fill?.failed.length ?? 0} falhas.`);
    for (const failure of report.fill?.failed ?? []) console.log(`  falha: ${failure}`);
    if (report.screenshot) console.log(`screenshot: ${report.screenshot}`);
    if (report.inventory) console.log(`campos identificados: ${report.inventory}`);
    if ((report.plan?.pending.length ?? 0) + (report.plan?.toReview.length ?? 0) > 0) {
      console.log(`Responda o que faltou uma vez, e a resposta é reaproveitada: pnpm career teach ${report.runId}  (depois: pnpm career fill ${j.id})`);
    }
    console.log("Nada foi enviado. Enviar fica com você.");
  });

program
  .command("teach <run>")
  .description("Responde, uma vez, os campos que o preenchimento não resolveu (ou que a IA escreveu); a resposta vai para o banco e é reutilizada")
  .option("--all", "inclui também os campos opcionais sem resposta")
  .action(async (run: string, o: { all?: boolean }) => {
    const inv = readInventory(Number(run));
    if (!inv) { console.error(`sem inventário da run ${run} (rode pnpm career fill <id> antes)`); process.exitCode = 1; return; }
    const todo = teachCandidates(inv, { all: o.all });
    if (todo.length === 0) { console.log("nada a responder nesta run."); return; }
    const engine = new AnswerEngine(repos());
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    let saved = 0;
    console.log(`${inv.company} · ${inv.title} (${inv.language}) · ${todo.length} campo(s). Enter pula; em campo com texto da IA, Enter aprova o texto.\n`);
    try {
      for (const [i, f] of todo.entries()) {
        console.log(`[${i + 1}/${todo.length}] ${f.label}${f.required ? " *" : ""}  (${f.kind})`);
        if (f.options?.length) f.options.forEach((opt, n) => console.log(`   ${n + 1}) ${opt}`));
        if (f.answer) console.log(`   texto atual (${f.resolver}): ${f.answer}`);
        else if (f.reason) console.log(`   motivo: ${f.reason}`);
        const raw = (await rl.question("> ")).trim();
        let answer = raw || f.answer || "";
        if (!answer) continue;
        if (raw && f.options?.length) {
          const byNumber = /^\d+$/.test(raw) ? f.options[Number(raw) - 1] : undefined;
          const byText = f.options.find((opt) => norm(opt) === norm(raw));
          answer = byNumber ?? byText ?? "";
          if (!answer) { console.log("   opção inválida, pulei.\n"); continue; }
        }
        const violations = checkAnswers({ [f.label]: answer }, policy(), {});
        if (violations.length) { console.log(`   não gravei: ${violations.map((v) => v.detail).join("; ")}\n`); continue; }
        engine.approveHuman(f.label, answer, inv.language, inv.company);
        saved += 1;
        console.log("   gravado.\n");
      }
    } finally {
      rl.close();
    }
    console.log(`${saved} resposta(s) gravada(s) no banco. Rode de novo: pnpm career fill ${inv.jobId}`);
  });

// ---------- Navegador: login / signup / profile-sync ----------
const siteArg = (s: string): SiteId => {
  if (!["gupy", "linkedin", "indeed", "glassdoor"].includes(s)) throw new Error(`site inválido: ${s}`);
  return s as SiteId;
};
const modeOpt = (v: string): ApplyMode => {
  if (!["DRY_RUN", "ASSISTED", "AUTO"].includes(v)) throw new Error(`modo inválido: ${v}`);
  return v as ApplyMode;
};

program
  .command("login <site>")
  .description("Autentica na plataforma (gupy|linkedin|indeed|glassdoor) usando sessão persistente + CRED_* do .env")
  .option("--headless", "sem janela (não recomendado no primeiro login)")
  .option("--wait", "mantém a janela aberta se precisar de ação humana (OTP/captcha)")
  .action(async (site: string, o: { headless?: boolean; wait?: boolean }) => {
    const r = await loginAction(repos(), siteArg(site), { headless: o.headless, keepOpenOnHuman: o.wait ?? true });
    console.log(JSON.stringify(r));
    if (!r.ok) process.exitCode = 2;
  });

program
  .command("signup <site>")
  .description("Cadastro do zero. Preenche com o perfil canônico; para em OTP/captcha/confirmação de e-mail")
  .option("--mode <mode>", "DRY_RUN | ASSISTED (AUTO não se aplica a cadastro)", modeOpt, "DRY_RUN")
  .option("--persona <id>")
  .option("--lang <pt|en>")
  .option("--headless")
  .action(async (site: string, o: { mode: ApplyMode; persona?: string; lang?: "pt" | "en"; headless?: boolean }) => {
    const r = await signupAction(repos(), siteArg(site), { mode: o.mode === "AUTO" ? "ASSISTED" : o.mode, persona: o.persona as never, lang: o.lang, headless: o.headless, keepOpenOnHuman: true });
    console.log(JSON.stringify(r));
  });

program
  .command("profile-sync <site>")
  .description("Compara o perfil da plataforma com o canônico e corrige (DRY_RUN só mostra o diff)")
  .option("--mode <mode>", "DRY_RUN | ASSISTED | AUTO (limitado ao máximo do site em sources.ts)", modeOpt, "DRY_RUN")
  .option("--persona <id>")
  .option("--lang <pt|en>")
  .option("--headless")
  .action(async (site: string, o: { mode: ApplyMode; persona?: string; lang?: "pt" | "en"; headless?: boolean }) => {
    const r = await profileSyncAction(repos(), siteArg(site), { mode: o.mode, persona: o.persona as never, lang: o.lang, headless: o.headless, keepOpenOnHuman: true });
    if (r.blocked) { console.log(`bloqueado: ${r.blocked}`); process.exitCode = 2; return; }
    printTable(r.diffs.map((d) => ({ field: d.field, changed: d.changed ? "SIM" : "", current: (d.current ?? "").slice(0, 40), desired: d.desired.slice(0, 40) })));
    console.log(`aplicados: ${r.applied} · pulados: ${r.skipped}`);
  });

program
  .command("profile")
  .description("Mostra o perfil canônico que será sincronizado")
  .option("--persona <id>")
  .option("--lang <pt|en>", "idioma", "en")
  .action(async (o: { persona?: string; lang: "pt" | "en" }) => {
    const { buildCanonicalProfile } = await import("@career/browser");
    const p = buildCanonicalProfile({ persona: o.persona as never, lang: o.lang });
    console.log(JSON.stringify({ ...p, email: p.email ? "(definido)" : "(vazio: PROFILE_EMAIL)", phone: p.phone ? "(definido)" : "(vazio: PROFILE_PHONE)" }, null, 2));
  });

// ---------- Timeline ----------
program
  .command("runs")
  .description("Execuções recentes do navegador")
  .option("--site <site>")
  .option("--outcome <o>", "OK | BLOCKED | WAITING_HUMAN | FAILED | RUNNING")
  .option("--limit <n>", "limite", (v) => Number(v), 20)
  .action((o: { site?: string; outcome?: string; limit: number }) => {
    const rows = repos().listRuns({ site: o.site, outcome: o.outcome as never, limit: o.limit });
    printTable(rows.map((r) => ({ id: r.id, site: r.site, action: r.action, mode: r.mode, outcome: r.outcome, block: r.blockReason ?? "", started: r.startedAt.slice(0, 19), error: (r.error ?? "").slice(0, 40) })));
  });

program
  .command("timeline [runId]")
  .description("Sem id: resumo de bloqueios/erros por site. Com id: marcos da execução")
  .action((runId?: string) => {
    const r = repos();
    if (!runId) {
      const s = r.blockersSummary();
      printTable(Object.entries(s).map(([site, v]) => ({ site, total: v.total, ok: v.ok, blocked: v.blocked, waiting: v.waiting, failed: v.failed, lastBlock: v.lastBlock ?? "", lastError: v.lastError ?? "" })));
      return;
    }
    const { run, events } = r.getRunTimeline(Number(runId));
    if (!run) { console.error("run não encontrada"); process.exitCode = 1; return; }
    console.log(`#${run.id} ${run.site} ${run.action} [${run.mode}] → ${run.outcome}${run.blockReason ? ` (${run.blockReason})` : ""}`);
    printTable(events.map((e) => ({ ts: e.ts.slice(11, 19), status: e.status, step: e.step, detail: (e.detail ?? "").slice(0, 70), shot: e.screenshotPath ? "📷" : "" })));
  });

// ---------- Descoberta por API pública (docs/DISCOVERY.md) ----------
const parseSources = (list: string): DiscoverySourceId[] => {
  const ids = new Set<DiscoverySourceId>();
  for (const item of list.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (item === "ats") DOCUMENTED_ATS.forEach((s) => ids.add(s));
    else if (item in DISCOVERY_SOURCES) ids.add(item as DiscoverySourceId);
    else throw new Error(`fonte inválida: ${item}`);
  }
  return [...ids];
};

program
  .command("discover")
  .description("Descobre vagas pelas APIs públicas, aplica os guardrails e salva as que não forem bloqueadas")
  .option("--source <list>", "himalayas,remotive,remoteok,ats (ats = Greenhouse, Lever, Ashby, SmartRecruiters e Workable; bamboohr e workday só por nome)", "himalayas,remotive,remoteok,ats")
  .option("--dry-run", "busca e avalia, sem salvar vagas")
  .action(async (o: { source: string; dryRun?: boolean }) => {
    const r = repos();
    const guardPolicy = policy();
    const history = r.applicationHistory();
    const started = Date.now();
    const results = await discover({
      sources: parseSources(o.source),
      queries: DISCOVERY_QUERIES,
      boards: ATS_BOARDS,
      fetchJson: makeFetchJson(),
      requestsToday: r.discoveryRequestsToday(),
    });
    const rows: Array<Record<string, unknown>> = [];
    for (const res of results) {
      const counts = { novas: 0, repetidas: 0, ok: 0, revisar: 0, bloqueadas: 0 };
      const blockedBy: Record<string, number> = {};
      for (const job of res.jobs) {
        // A fonte já diz que a vaga não aceita quem trabalha do Brasil: bloqueia antes do texto.
        const guard = job.eligibleFromBrazil === false ? null : checkJob(job, guardPolicy, history);
        if (!guard || guard.status === "block") {
          counts.bloqueadas += 1;
          for (const reason of guard?.reasons ?? ["location_restricted"]) blockedBy[reason] = (blockedBy[reason] ?? 0) + 1;
          continue;
        }
        if (guard.status === "ok") counts.ok += 1;
        else counts.revisar += 1;
        if (o.dryRun) continue;
        const saved = r.upsertJob(enrichJob(job));
        if (saved.created) counts.novas += 1;
        else counts.repetidas += 1;
      }
      // As requisições contam para o teto diário mesmo no --dry-run.
      r.logEvent("discovery.fetch", { source: res.source, requests: res.requests, fetched: res.fetched, target: res.jobs.length, ...counts, blockedBy, errors: res.errors.length, dryRun: Boolean(o.dryRun) });
      rows.push({ fonte: DISCOVERY_SOURCES[res.source].label, req: res.requests, teto: res.skippedByLimit || "", vagas: res.fetched, alvo: res.jobs.length, ...counts, erros: res.errors.length });
    }
    printTable(rows);
    for (const res of results) for (const error of res.errors) console.error(`erro ${error}`);
    log.info({ action: "discovery.finished", duration: Date.now() - started });
    if (o.dryRun) console.log("(--dry-run: nada foi salvo)");
  });

program
  .command("sources")
  .description("Lista as fontes de vagas do registro e como cada uma é tratada (api, manual, rede de talentos, fora)")
  .option("--status <status>", "api | api_unofficial | manual | network | excluded")
  .action((o: { status?: string }) => {
    const rows = SOURCE_REGISTRY.filter((e) => !o.status || e.status === o.status);
    const boards = (id: string) => ATS_BOARDS.filter((b) => b.ats === id).length;
    printTable(rows.map((e) => ({ id: e.id, grupo: e.group, status: e.status, boards: e.discoverySource ? boards(e.discoverySource) : "", nota: e.note ?? "" })));
    if (!o.status || o.status === "network") {
      console.log(`Redes de talento: cadastro único, uma por vez, até ${NETWORK_LIMITS.maxPerDay}/dia, pausa de ${NETWORK_LIMITS.minGapMinutes}-${NETWORK_LIMITS.maxGapMinutes} min. Não são varridas.`);
    }
  });

program
  .command("boards")
  .description("Confere os boards de carreira (ATS_BOARDS): vagas abertas e vagas do cargo-alvo em cada um")
  .option("--ats <ats>", "teste avulso de um board fora do ATS_BOARDS: greenhouse, lever, ashby, smartrecruiters, workable, bamboohr ou workday")
  .option("--token <token>", "token do board (final do endereço de carreiras; no Workday, o tenant)")
  .option("--company <nome>", "nome da empresa (padrão: o token)")
  .option("--dc <n>", "só Workday: número do data center (wd5 → 5)")
  .option("--site <site>", "só Workday: nome do site de carreiras")
  .option("--raw", "mostra o começo da resposta crua da API (para conferir o formato)")
  .action(async (o: { ats?: string; token?: string; company?: string; dc?: string; site?: string; raw?: boolean }) => {
    const fetchJson = makeFetchJson();
    let boards: AtsBoard[] = ATS_BOARDS;
    if (o.ats || o.token) {
      if (!o.ats || !o.token) throw new Error("use --ats e --token juntos");
      if (!(o.ats in DISCOVERY_SOURCES) || ["himalayas", "remotive", "remoteok"].includes(o.ats)) throw new Error(`ats inválido: ${o.ats}`);
      const workday = o.ats === "workday" ? { dc: Number(o.dc), site: o.site ?? "" } : undefined;
      if (workday && (!Number.isInteger(workday.dc) || !workday.site)) throw new Error("Workday precisa de --dc e --site");
      boards = [{ company: o.company ?? o.token, ats: o.ats as AtsKind, token: o.token, ...(workday ? { workday } : {}) }];
    }
    const checks = await checkBoards(boards, fetchJson);
    printTable(checks.map((c) => ({ empresa: c.board.company, ats: c.board.ats, board: c.board.token, vagas: c.total, alvo: c.target, status: c.error ?? c.note ?? "ok" })));
    if (o.raw) {
      for (const board of boards) {
        try {
          const body = atsBody(board);
          const json = await fetchJson(atsUrl(board), body === undefined ? undefined : { body });
          console.log(`\n[${board.ats}/${board.token}] ${atsUrl(board)}\n${JSON.stringify(json).slice(0, 900)}`);
        } catch (error) {
          console.log(`\n[${board.ats}/${board.token}] erro: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  });

program
  .command("digest")
  .description("Resumo das vagas descobertas: nota, guardrails, salário anunciado e fonte (sem piso e sem pretensão)")
  .option("--days <n>", "janela em dias", (v) => Number(v), 1)
  .option("--limit <n>", "máximo de vagas", (v) => Number(v), 20)
  .action((o: { days: number; limit: number }) => {
    const r = repos();
    const guardPolicy = policy();
    const history = r.applicationHistory();
    const since = new Date(Date.now() - o.days * 86_400_000).toISOString();
    const picked: Array<{ id: number; url: string; row: Record<string, unknown> }> = [];
    for (const j of r.jobsDiscoveredSince(since)) {
      if (j.status === "REJECTED" || j.status === "APPLIED") continue;
      const guard = checkJob(guardInput(j), guardPolicy, history);
      if (guard.status === "block") continue;
      const pub = publicDecision(guard);
      picked.push({ id: j.id, url: j.url, row: { id: j.id, nota: j.score, guardrails: pub.status, salario: pub.pay, cargo: j.title.slice(0, 44), empresa: j.companyName.slice(0, 22), fonte: j.source ?? "" } });
      if (picked.length >= o.limit) break;
    }
    printTable(picked.map((p) => p.row));
    for (const p of picked) console.log(`#${p.id} ${p.url}`);
    const sources = [...new Set(picked.map((p) => String(p.row.fonte)))].filter((s): s is DiscoverySourceId => s in DISCOVERY_SOURCES);
    if (sources.length) console.log(`Fontes: ${sources.map((s) => DISCOVERY_SOURCES[s].attribution).join("; ")}.`);
    console.log("Detalhes e resposta de salário: pnpm career guard <id>");
  });

program
  .command("guard <id>")
  .description("Guardrails de uma vaga salva: status, motivos e a resposta de salário (só no seu terminal)")
  .action((id: string) => {
    const r = repos();
    const j = r.getJob(Number(id));
    if (!j) { console.error("vaga não encontrada"); process.exitCode = 1; return; }
    const guard = checkJob(guardInput(j), policy(), r.applicationHistory());
    printGuard(guard);
    if (guard.salaryAnswer) console.log(`resposta de salário: ${guard.salaryAnswer}`);
    console.log(`fica com você: ${HUMAN_ONLY_ACTIONS.join("; ")}`);
  });

program
  .command("rates")
  .description("Base, pacote e breakeven por hora a partir do extrato de remuneração (nada é gravado)")
  .requiredOption("--base <brl>", "salário-base por ano, R$")
  .requiredOption("--package <brl>", "remuneração total por ano, R$")
  .requiredOption("--usd-brl <rate>", "R$ por US$")
  .option("--billable-hours <h>", "horas faturáveis por ano como contrato", "1832")
  .option("--contractor-costs <share>", "custos de PJ sobre o faturamento", "0.175")
  .action((o: { base: string; package: string; usdBrl: string; billableHours: string; contractorCosts: string }) => {
    const rates = compensationRates({
      baseBrlYear: Number(o.base),
      packageBrlYear: Number(o.package),
      usdBrl: Number(o.usdBrl),
      billableHours: Number(o.billableHours),
      contractorCosts: Number(o.contractorCosts),
    });
    console.log(`salário-base por hora: USD ${rates.baseUsdH.toFixed(2)}`);
    console.log(`pacote total por hora: USD ${rates.packageUsdH.toFixed(2)}`);
    console.log(`breakeven como contrato: USD ${rates.breakEvenUsdH.toFixed(2)}`);
  });

program
  .command("stats")
  .description("Métricas para o dashboard")
  .action(() => {
    console.log(JSON.stringify(repos().stats(), null, 2));
  });

registerRecruiterCommands(program, { outreach: () => makeOutreachRepos(openDb()), policy });

program.parseAsync(process.argv).catch((err) => {
  log.error({ action: "cli.fatal", error: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
