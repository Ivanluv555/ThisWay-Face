import visitor from './i18n-visitor.js';
import presenter from './i18n-presenter.js';
import messages from './i18n-messages.js';

const key = 'thisway.language';
const normalize = (value) => value === 'zh-CN' ? 'zh-CN' : 'en';
const catalog = { ...presenter, ...visitor, ...messages };
let language = 'en';
try {
  language = normalize(localStorage.getItem(key));
} catch {
  // The selector still works for this page when browser storage is disabled.
}

export function t(source, values = {}) {
  const template = language === 'zh-CN' && Object.hasOwn(catalog, source) ? catalog[source] : source;
  return String(template ?? '').replace(/\{(\w+)\}/g, (match, name) =>
    Object.hasOwn(values, name) ? values[name] : match);
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The JSON API stays in English. Match only known, complete messages; preserve unknown diagnostics verbatim.
const patterns = Object.keys(messages).filter((source) => /\{\w+\}/.test(source)).map((source) => {
  const parts = source.split(/\{(\w+)\}/g);
  const names = parts.filter((_, i) => i % 2);
  const regexp = new RegExp(`^${parts.map((part, i) => i % 2 ? '(.+?)' : escapeRegex(part)).join('')}$`, 's');
  return { source, regexp, names };
});

export function message(source) {
  if (!source || language === 'en') return source ?? '';
  if (Object.hasOwn(catalog, source)) return t(source);
  for (const pattern of patterns) {
    const match = pattern.regexp.exec(source);
    if (match) {
      return t(pattern.source, Object.fromEntries(pattern.names.map((name, i) => [name, t(match[i + 1])])));
    }
  }
  return source;
}

export function initLanguage(onChange) {
  const text = [...document.querySelectorAll('[data-i18n]')].map((el) => [el, el.textContent.trim()]);
  const labels = [...document.querySelectorAll('[data-i18n-aria]')].map((el) => [el, el.getAttribute('aria-label')]);
  const select = document.querySelector('[data-language]');

  const paint = () => {
    document.documentElement.lang = language;
    select.value = language;
    for (const [el, source] of text) el.textContent = t(source);
    for (const [el, source] of labels) el.setAttribute('aria-label', t(source));
  };
  const change = (value) => {
    const next = normalize(value);
    if (next === language) return;
    language = next;
    paint();
    onChange();
  };

  paint();
  select.addEventListener('change', () => {
    change(select.value);
    try {
      localStorage.setItem(key, language);
    } catch {
      // No persistence without browser storage.
    }
  });
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) change(event.newValue);
  });
}
