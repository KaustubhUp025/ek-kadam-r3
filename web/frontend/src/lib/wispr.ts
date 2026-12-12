// Port of web/static/js/wispr.js. Wispr Flow runs on the user's device and pastes into the focused
// field. The page cannot talk to it; it can only notice that a block of text has arrived.
import { isKey, t, type Lang, type Vars } from "../i18n";

/** What wispr.js reads from `navigator`. Injectable so tests can try each device. */
export interface Device { userAgent: string; platform: string }

const currentDevice = (): Device => ({
  userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
  platform: typeof navigator !== "undefined" ? navigator.platform : "",
});

// On Android, Wispr Flow is a bubble the speaker taps, not a key (real Pixel test, 8 Dec).
export const isAndroid = (device: Device = currentDevice()): boolean => /Android/i.test(device.userAgent);

export function shortcutName(device: Device = currentDevice(), lang?: Lang): string {
  return isAndroid(device) ? t("wispr.bubble", {}, lang)
    : /Mac/i.test(device.platform) ? "Fn + Space" : "Ctrl + Win + Space";
}

/** A Wispr instruction in the words that fit this device: the "...Android" line when there is one. */
export function wisprHow(name: string, vars: Vars = {}, device: Device = currentDevice(), lang?: Lang): string {
  const android = `${name}Android`;
  const key = isAndroid(device) && isKey(android) ? android : name;
  return t(key, { key: shortcutName(device, lang), ...vars }, lang);
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

export interface PasteWatch {
  clear(): void;
  /** A Save tapped while text is still settling must still see where it came from. */
  flush(): void;
  /** Stop listening (React effects clean up; wispr.js never needed to). */
  stop(): void;
}

export function watchForPaste(field: TextField, onPaste: (text: string) => void): PasteWatch {
  let before = field.value.length;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onInput = (raw: Event) => {
    const event = raw as InputEvent;
    const grew = field.value.length - before;
    before = field.value.length;
    // Phone keyboards and Hindi input methods compose a word letter by letter: that is typing.
    if (event.isComposing || event.inputType === "insertCompositionText") return;
    // Android's Wispr bubble is an accessibility service: it may paste, or replace the field's text.
    const block = event.inputType === "insertFromPaste" || event.inputType === "insertReplacementText"
      || (event.data != null && event.data.length > 1)
      || (!event.inputType && grew > 2);
    if (!block) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; onPaste(field.value); }, 500);  // let the paste settle
  };
  field.addEventListener("input", onInput);
  return {
    clear() { if (timer) clearTimeout(timer); timer = null; field.value = ""; before = 0; },
    flush() { if (timer) { clearTimeout(timer); timer = null; onPaste(field.value); } },
    stop() { if (timer) clearTimeout(timer); timer = null; field.removeEventListener("input", onInput); },
  };
}

// The page cannot tell Wispr Flow from Ctrl+V or another dictation app. So text is called
// "from Wispr Flow" only when it arrives within a minute of the grown-up tapping a Wispr button
// for that field (Neon review, slice 5); anything else is "dictated or pasted".
export const WISPR_WINDOW_MS = 60000;
export function armWispr(field: HTMLElement): void { field.dataset.wisprAt = String(Date.now()); }
export function cameFromWispr(field: HTMLElement): boolean {
  return Date.now() - Number(field.dataset.wisprAt || 0) < WISPR_WINDOW_MS;
}
