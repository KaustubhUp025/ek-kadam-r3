// Wispr Flow runs on the user's computer and pastes into the focused field. The
// page cannot talk to it; it can only notice that a block of text has arrived.
function watchForPaste(field, onPaste) {
  let before = field.value.length;
  let timer;
  field.addEventListener("input", (event) => {
    const grew = field.value.length - before;
    before = field.value.length;
    // Phone keyboards and Hindi input methods compose a word letter by letter: that is typing.
    if (event.isComposing || event.inputType === "insertCompositionText") return;
    // Android's Wispr bubble is an accessibility service: it may paste, or replace the field's text.
    const block = event.inputType === "insertFromPaste" || event.inputType === "insertReplacementText"
      || (event.data && event.data.length > 1)
      || (!event.inputType && grew > 2);
    if (!block) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; onPaste(field.value); }, 500);  // let the paste settle
  });
  return {
    clear() { clearTimeout(timer); timer = null; field.value = ""; before = 0; },
    // A Save tapped while text is still settling must still see where it came from.
    flush() { if (timer) { clearTimeout(timer); timer = null; onPaste(field.value); } },
  };
}

// On Android, Wispr Flow is a bubble the speaker taps, not a key (real Pixel test, 8 Dec).
const onAndroid = /Android/i.test(navigator.userAgent);
const shortcutName = () => (onAndroid ? t("wispr.bubble")
  : /Mac/i.test(navigator.platform) ? "Fn + Space" : "Ctrl + Win + Space");
// A Wispr instruction in the words that fit this device: the "...Android" line when there is one.
function wisprHow(name, vars = {}) {
  const key = onAndroid && I18N[`${name}Android`] ? `${name}Android` : name;
  return t(key, { key: shortcutName(), ...vars });
}

// The page cannot tell Wispr Flow from Ctrl+V or another dictation app. So text is called
// "from Wispr Flow" only when it arrives within a minute of the grown-up tapping a Wispr button
// for that field (Neon review, slice 5); anything else is "dictated or pasted".
const WISPR_WINDOW_MS = 60000;
function armWispr(field) { field.dataset.wisprAt = String(Date.now()); }
function cameFromWispr(field) { return Date.now() - Number(field.dataset.wisprAt || 0) < WISPR_WINDOW_MS; }
