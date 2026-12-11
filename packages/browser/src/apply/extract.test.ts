import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { EXTRACT_SCRIPT } from "./extract.js";
import type { FormField } from "./types.js";

/** Formulário no estilo dos ATS: label[for], asterisco, fieldset/legend, select, anexo escondido, combobox. */
const HTML = `<!doctype html><body><form>
  <label for="fn">First Name <span>*</span></label><input id="fn" name="first_name" type="text" required>
  <label for="em">Email *</label><input id="em" type="email">
  <label for="ph">Phone</label><input id="ph" type="tel">
  <label for="li">LinkedIn Profile</label><input id="li" type="url">
  <label for="why">Why do you want to work here? *</label><textarea id="why" maxlength="600"></textarea>
  <label>Years of experience<input type="number" name="yrs"></label>
  <input type="text" aria-label="Current company">
  <label for="cv">Resume/CV *</label><input id="cv" type="file" style="display:none">
  <label for="co">Country</label><select id="co"><option value="">Select...</option><option value="br">Brazil</option><option value="us">United States</option></select>
  <fieldset><legend>Are you legally authorized to work in the US? *</legend>
    <label><input type="radio" name="auth" value="y"> Yes</label>
    <label><input type="radio" name="auth" value="n"> No</label>
  </fieldset>
  <fieldset><legend>Which of these do you use?</legend>
    <label><input type="checkbox" name="tools" value="a"> Databricks</label>
    <label><input type="checkbox" name="tools" value="b"> Datadog</label>
  </fieldset>
  <label><input type="checkbox" name="consent"> I agree to the privacy policy *</label>
  <label for="sch">School</label><input id="sch" type="text" role="combobox" aria-haspopup="listbox">
  <input type="hidden" name="token" value="x"><input type="submit" value="Submit">
  <input type="text" id="off" disabled aria-label="Disabled field">
</form></body>`;

function run(html: string): FormField[] {
  const dom = new JSDOM(html, { runScripts: "outside-only" });
  const w = dom.window as unknown as Record<string, unknown> & { eval: (s: string) => unknown };
  // O jsdom não faz layout nem tem CSS.escape: simula só o que o script usa.
  (w["CSS"] as unknown) = { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "\\$&") };
  (w["Element"] as { prototype: { getBoundingClientRect: () => unknown } }).prototype.getBoundingClientRect = () => ({ width: 100, height: 20, x: 0, y: 0 });
  return w.eval(EXTRACT_SCRIPT) as FormField[];
}

describe("EXTRACT_SCRIPT (formulário no estilo dos ATS)", () => {
  const fields = run(HTML);
  const byLabel = (label: string) => fields.find((f) => f.label === label);

  it("lê tipo, rótulo e obrigatoriedade pelo rótulo, sem asterisco no texto", () => {
    expect(byLabel("First Name")).toMatchObject({ kind: "text", required: true });
    expect(byLabel("Email")).toMatchObject({ kind: "email", required: true });
    expect(byLabel("Phone")).toMatchObject({ kind: "tel", required: false });
    expect(byLabel("LinkedIn Profile")).toMatchObject({ kind: "url" });
    expect(byLabel("Why do you want to work here?")).toMatchObject({ kind: "textarea", required: true, maxLength: 600 });
    expect(byLabel("Years of experience")).toMatchObject({ kind: "number" });
    expect(byLabel("Current company")).toMatchObject({ kind: "text" });
  });

  it("anexo escondido é lido (o input de arquivo costuma ficar oculto)", () => {
    expect(byLabel("Resume/CV")).toMatchObject({ kind: "file", required: true });
  });

  it("select traz as opções sem o placeholder", () => {
    expect(byLabel("Country")).toMatchObject({ kind: "select", options: ["Brazil", "United States"] });
  });

  it("radio e checkbox em grupo usam a legend e guardam uma key por opção", () => {
    const radio = byLabel("Are you legally authorized to work in the US?");
    expect(radio).toMatchObject({ kind: "radio", required: false, options: ["Yes", "No"] });
    expect(radio?.optionKeys).toHaveLength(2);
    expect(new Set(radio?.optionKeys).size).toBe(2);
    expect(byLabel("Which of these do you use?")).toMatchObject({ kind: "checkbox", options: ["Databricks", "Datadog"] });
  });

  it("checkbox único (consentimento) é um campo com o próprio rótulo", () => {
    expect(byLabel("I agree to the privacy policy")).toMatchObject({ kind: "checkbox", required: true });
  });

  it("lista pesquisável vira combobox; hidden, submit e desabilitados ficam de fora", () => {
    expect(byLabel("School")).toMatchObject({ kind: "combobox" });
    expect(fields.find((f) => f.label === "Disabled field")).toBeUndefined();
    expect(fields.some((f) => /token|submit/i.test(f.label))).toBe(false);
  });

  it("cada campo tem key única", () => {
    const keys = fields.flatMap((f) => [f.key, ...(f.optionKeys ?? [])]);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
