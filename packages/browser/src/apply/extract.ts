import type { Page } from "playwright";
import type { FormField } from "./types.js";

/**
 * Lê os campos do formulário pelo rótulo (label[for], label que envolve, aria-label, legend, placeholder).
 * Escrito como texto para rodar dentro da página sem passar pelo transpilador (evita `__name` do tsx).
 * Marca cada elemento com data-career-field para o preenchimento achá-lo depois, sem seletor do site.
 */
export const EXTRACT_SCRIPT = String.raw`(() => {
  var text = function (el) { return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim(); };
  var clean = function (s) { return (s || '').replace(/\*/g, ' ').replace(/\s+/g, ' ').trim(); };
  var visible = function (el) {
    var r = el.getBoundingClientRect();
    var s = window.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  var rawLabel = function (el) {
    var t = '';
    if (el.id) { var l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) t = text(l); }
    if (!t) { var w = el.closest('label'); if (w) t = text(w); }
    if (!t && el.getAttribute('aria-label')) t = el.getAttribute('aria-label');
    if (!t && el.getAttribute('aria-labelledby')) {
      t = el.getAttribute('aria-labelledby').split(/\s+/).map(function (id) { return text(document.getElementById(id)); }).join(' ');
    }
    if (!t) { var fs = el.closest('fieldset'); var lg = fs && fs.querySelector('legend'); if (lg) t = text(lg); }
    if (!t) t = el.getAttribute('placeholder') || el.getAttribute('name') || '';
    return t;
  };
  var groupLabel = function (el) {
    var fs = el.closest('fieldset');
    var lg = fs && fs.querySelector('legend');
    if (lg) return text(lg);
    var g = el.closest('[role="radiogroup"], [role="group"]');
    if (g) {
      var by = g.getAttribute('aria-labelledby');
      if (by) return by.split(/\s+/).map(function (id) { return text(document.getElementById(id)); }).join(' ');
      if (g.getAttribute('aria-label')) return g.getAttribute('aria-label');
    }
    return el.getAttribute('name') || '';
  };

  var fields = [];
  var groups = {};
  var n = 0;
  var next = function () { n += 1; return 'cf' + n; };

  Array.prototype.forEach.call(document.querySelectorAll('input, textarea, select'), function (el) {
    var tag = el.tagName.toLowerCase();
    var type = tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : tag;
    if (['hidden', 'submit', 'button', 'image', 'reset', 'search'].indexOf(type) >= 0 || el.disabled) return;
    var selfVisible = visible(el);
    if (!selfVisible && type !== 'radio' && type !== 'checkbox' && type !== 'file') return;

    var raw = rawLabel(el);
    var required = !!el.required || el.getAttribute('aria-required') === 'true' || /\*/.test(raw);

    if (type === 'radio' || type === 'checkbox') {
      var name = el.getAttribute('name') || '';
      var key = next();
      el.setAttribute('data-career-field', key);
      var optionLabel = clean(raw);
      if (name && document.querySelectorAll('input[type="' + type + '"][name="' + CSS.escape(name) + '"]').length > 1) {
        var gk = type + ':' + name;
        if (!groups[gk]) {
          groups[gk] = { key: 'g' + key, label: clean(groupLabel(el)) || clean(name), kind: type, required: required, options: [], optionKeys: [] };
          fields.push(groups[gk]);
        }
        groups[gk].options.push(optionLabel);
        groups[gk].optionKeys.push(key);
        if (required) groups[gk].required = true;
      } else {
        fields.push({ key: key, label: optionLabel, kind: type, required: required });
      }
      return;
    }

    var k = next();
    el.setAttribute('data-career-field', k);
    var label = clean(raw);
    if (type === 'file') { fields.push({ key: k, label: label, kind: 'file', required: required }); return; }
    if (tag === 'select') {
      var opts = Array.prototype.filter.call(el.options, function (o) { return o.value !== ''; }).map(function (o) { return clean(o.textContent); });
      fields.push({ key: k, label: label, kind: 'select', required: required, options: opts });
      return;
    }
    var role = (el.getAttribute('role') || '').toLowerCase();
    if (role === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox') { fields.push({ key: k, label: label, kind: 'combobox', required: required }); return; }
    var kind = tag === 'textarea' ? 'textarea' : (['email', 'tel', 'url', 'number'].indexOf(type) >= 0 ? type : 'text');
    var f = { key: k, label: label, kind: kind, required: required };
    if (el.maxLength > 0) f.maxLength = el.maxLength;
    fields.push(f);
  });
  return fields;
})()`;

/** Campos do formulário aberto na página (vazio = nenhum formulário reconhecido). */
export async function extractFields(page: Page): Promise<FormField[]> {
  const fields = (await page.evaluate(EXTRACT_SCRIPT)) as FormField[];
  return fields.filter((f) => f.label.length > 0);
}
