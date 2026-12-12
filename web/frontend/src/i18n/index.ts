// Port of web/static/js/i18n.js: t(), the language (kept where r3/ui keeps it: the "lang" field of
// the ek.settings JSON, "hi" or "en"), and serverText(). Card content is never translated.
import { en, type I18nKey } from "./en";
import { hi } from "./hi";
import { saveSettings, settings, type Lang } from "../lib/storage";

export type { I18nKey } from "./en";
export type { Lang } from "../lib/storage";

export const STRINGS: Record<Lang, Record<I18nKey, string>> = { en, hi };

export const isKey = (key: string): key is I18nKey => Object.prototype.hasOwnProperty.call(en, key);

/** Same rule as i18n.js lang(): anything other than "hi" is English. */
export const getLang = (): Lang => (settings().lang === "hi" ? "hi" : "en");

/** Writes ek.settings.lang as parent.js switchLanguage() does, then fires the same "ek:lang" event. */
export function setLang(next: Lang): void {
  saveSettings({ lang: next });
  if (typeof document !== "undefined") document.documentElement.lang = next;
  if (typeof window !== "undefined") window.dispatchEvent(new Event("ek:lang"));
}

export const toggleLang = (): Lang => {
  const next: Lang = getLang() === "hi" ? "en" : "hi";
  setLang(next);
  return next;
};

export type Vars = Record<string, string | number>;

/** t("key", { name: value }) fills {name}. An unknown key comes back as itself, as in i18n.js. */
export function t(key: I18nKey | string, vars: Vars = {}, lang: Lang = getLang()): string {
  let text = isKey(key) ? (STRINGS[lang][key] ?? en[key]) : key;
  for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
  return text;
}

// Server replies are English: show the Hindi version of the ones we know, others as they are.
const SERVER: [string, I18nKey][] = [["The example hint gives away: ", "srv.leak"],
  ["Highlights must be words from the question: ", "srv.highlight"],
  ["The last hint narrows", "srv.narrow"], ["Add some homework text", "srv.noText"], ["Photo reading needs", "srv.noAi"],
  ["The AI has done all", "srv.budget"], ["We could not read questions", "srv.unreadable"],
  ["The AI could not read", "srv.waking"], ["Too many requests", "srv.tooMany"],
  ["Too many wrong access", "srv.wrongCodes"], ["File is too large", "srv.tooLarge"],
  ["Add the page first", "r5.srv.noPage"], ["We could not find steps", "r5.srv.noSteps"],
  ["Set the learner's age band first", "r5.srv.ageBand"]];

export function serverText(message: unknown): string {
  const text = String(message);
  // A browser's own fetch failure (offline) is not a server message: never show it raw, and never in English under HI.
  if (/^(Failed to fetch|NetworkError when attempting to fetch|Load failed)/.test(text)) return t("parent.unreachable");
  const hit = SERVER.find(([start]) => text.startsWith(start));
  return hit ? t(hit[1], { rest: text.slice(hit[0].length) }) : text;
}

/** A sheet's subject as shown: the server's default "Homework" (or none) reads in the page language (B8). */
export function subjectLabel(subject: string | undefined | null): string {
  return !subject || subject.trim().toLowerCase() === "homework" ? t("r5.subject.default") : subject;
}
