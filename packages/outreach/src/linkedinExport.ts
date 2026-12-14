import { detectLanguage, inputHash, normalizeProfileUrl, normalizeText, type BlockRef, type OutreachLang } from "@career/core";
import { BLOCKS, type Block } from "./blocks.js";
import { parseTable } from "./csv.js";
import { detectBlocks } from "./detect.js";

/**
 * Importa o histórico do "Obter uma cópia dos seus dados" do LinkedIn (messages.csv e
 * Connections.csv), arquivos oficiais. Não lê a caixa de entrada do LinkedIn nem usa navegador.
 */

export interface MeIdentity {
  /** Nomes com que você aparece como remetente (ex.: "Wesley Silva", "Wesley Gomes da Silva"). */
  names: readonly string[];
  /** URLs do seu perfil, se quiser identificar pelo link em vez do nome. */
  urls?: readonly string[];
}

export interface ExportConnection {
  name: string;
  url: string;
  company: string;
  position: string;
  connectedOn: string;
}

export interface ImportTouch {
  direction: "out" | "in";
  kind: "first_message" | "followup" | "reply";
  sentAt: string;
  blocks: BlockRef[];
  /** Só nas mensagens enviadas por mim. Resposta recebida não guarda o texto. */
  body?: string | undefined;
  contentHash: string;
}

export interface ImportEntry {
  url: string;
  name: string;
  company: string;
  language: OutreachLang;
  touches: ImportTouch[];
}

export interface ImportPlan {
  entries: ImportEntry[];
  skipped: { groupMessages: number; notMine: number; filteredOut: number; badDate: number };
}

export interface ImportOptions {
  me: MeIdentity;
  /** Perfis já cadastrados em `recruiters`: sempre importados. */
  knownUrls?: ReadonlySet<string> | undefined;
  /** Importa também quem não está cadastrado (use com recruiterUrls para filtrar). */
  includeAll?: boolean | undefined;
  /** Perfis do Connections.csv com cargo de recrutamento; filtra o `includeAll`. */
  recruiterUrls?: ReadonlySet<string> | undefined;
  blocks?: readonly Block[] | undefined;
}

const RECRUITER_TITLE = /recruit|talent|sourc|headhunt|people (partner|operations|team)|human resources|\brh\b|recrut|talentos|gente e gest/i;

export function isRecruiterLike(position: string | undefined, company?: string | undefined): boolean {
  return RECRUITER_TITLE.test(`${position ?? ""} ${company ?? ""}`);
}

export function parseConnections(csv: string): ExportConnection[] {
  return parseTable(csv, ["first name", "url"]).map((r) => ({
    name: `${r["first name"] ?? ""} ${r["last name"] ?? ""}`.trim(),
    url: normalizeProfileUrl(r["url"]) ?? "",
    company: r["company"] ?? "",
    position: r["position"] ?? "",
    connectedOn: r["connected on"] ?? "",
  }));
}

/** Perfis do Connections.csv cujo cargo ou empresa indica recrutamento. */
export function recruiterUrlsFromConnections(connections: readonly ExportConnection[]): Set<string> {
  return new Set(connections.filter((c) => c.url && isRecruiterLike(c.position, c.company)).map((c) => c.url));
}

/** "2024-05-14 13:22:11 UTC" → ISO. Null se a data não for legível. */
export function parseExportDate(input: string | undefined): string | null {
  if (!input) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\s*UTC|Z)?$/.exec(input.trim());
  const t = Date.parse(m ? `${m[1]}T${m[2]}Z` : input);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function isMe(name: string, url: string | null, me: MeIdentity): boolean {
  if (url && (me.urls ?? []).some((u) => normalizeProfileUrl(u) === url)) return true;
  const n = normalizeText(name);
  return n !== "" && me.names.some((x) => normalizeText(x) === n);
}

const profileUrls = (raw: string | undefined): string[] =>
  (raw ?? "")
    .split(/[\s,;]+/)
    .map((u) => normalizeProfileUrl(u))
    .filter((u): u is string => u !== null);

/**
 * Transforma o messages.csv em toques por recrutador, já com os blocos reconhecidos em cada
 * mensagem minha. Conversas em grupo e mensagens de quem não é o contato são ignoradas.
 */
export function planImport(messagesCsv: string, opts: ImportOptions, connections: readonly ExportConnection[] = []): ImportPlan {
  const blocks = opts.blocks ?? BLOCKS;
  const known = opts.knownUrls ?? new Set<string>();
  const skipped = { groupMessages: 0, notMine: 0, filteredOut: 0, badDate: 0 };
  const byUrl = new Map<string, ImportEntry>();
  const info = new Map(connections.map((c) => [c.url, c]));

  const rows = parseTable(messagesCsv, ["from", "to", "date", "content"]);
  for (const r of rows) {
    const sentAt = parseExportDate(r["date"]);
    if (!sentAt) {
      skipped.badDate++;
      continue;
    }
    const fromUrl = normalizeProfileUrl(r["sender profile url"]);
    const outbound = isMe(r["from"] ?? "", fromUrl, opts.me);

    let url: string | null;
    let name: string;
    if (outbound) {
      const to = profileUrls(r["recipient profile urls"]);
      if (to.length !== 1) {
        skipped.groupMessages++;
        continue;
      }
      url = to[0] as string;
      name = r["to"] ?? "";
    } else {
      url = fromUrl;
      name = r["from"] ?? "";
      if (!url) {
        skipped.notMine++;
        continue;
      }
    }

    const wanted = known.has(url) || (opts.includeAll === true && (!opts.recruiterUrls || opts.recruiterUrls.has(url)));
    if (!wanted) {
      skipped.filteredOut++;
      continue;
    }

    const content = r["content"] ?? "";
    const entry =
      byUrl.get(url) ??
      ({ url, name: info.get(url)?.name || name, company: info.get(url)?.company ?? "", language: "en", touches: [] } satisfies ImportEntry);
    entry.touches.push({
      direction: outbound ? "out" : "in",
      kind: outbound ? "followup" : "reply",
      sentAt,
      blocks: outbound ? detectBlocks(content, blocks) : [],
      body: outbound ? content : undefined,
      contentHash: inputHash("li-import", url, sentAt, outbound ? "out" : "in", normalizeText(content).slice(0, 200)),
    });
    byUrl.set(url, entry);
  }

  const entries = [...byUrl.values()];
  for (const e of entries) {
    e.touches.sort((a, z) => Date.parse(a.sentAt) - Date.parse(z.sentAt));
    const firstOut = e.touches.find((t) => t.direction === "out");
    if (firstOut) firstOut.kind = "first_message";
    const mine = e.touches.filter((t) => t.direction === "out").map((t) => t.body ?? "");
    const lang = detectLanguage(...mine);
    e.language = lang === "pt" ? "pt" : "en";
  }
  return { entries, skipped };
}
