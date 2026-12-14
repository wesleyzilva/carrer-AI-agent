/** CSV (RFC 4180): aspas, aspas duplicadas, vírgulas e quebras de linha dentro de campos. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export type CsvRecord = Record<string, string>;

/**
 * Lê um CSV do export do LinkedIn como lista de registros com cabeçalho em minúsculas.
 * Alguns arquivos (Connections.csv) trazem linhas de aviso antes do cabeçalho: ele é a primeira
 * linha que contém todos os nomes em `required`.
 */
export function parseTable(input: string, required: readonly string[]): CsvRecord[] {
  const rows = parseCsv(input);
  const need = required.map((r) => r.toLowerCase());
  const headerAt = rows.findIndex((r) => {
    const cells = r.map((c) => c.trim().toLowerCase());
    return need.every((n) => cells.includes(n));
  });
  if (headerAt < 0) return [];
  const header = (rows[headerAt] as string[]).map((c) => c.trim().toLowerCase());
  const out: CsvRecord[] = [];
  for (const r of rows.slice(headerAt + 1)) {
    if (r.every((c) => c.trim() === "")) continue;
    const rec: CsvRecord = {};
    header.forEach((h, idx) => {
      rec[h] = (r[idx] ?? "").trim();
    });
    out.push(rec);
  }
  return out;
}
