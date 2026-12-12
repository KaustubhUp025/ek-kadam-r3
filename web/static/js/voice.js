// Speaking: a committed clip if the words are fixed (tools/make_audio.py), otherwise the
// browser's own voice. No voice service is called while the app runs.
const Voice = (() => {
  let manifest = {};
  let audio = null;
  let finish = null;
  let turn = 0;
  const ready = fetch("/static/audio/manifest.json")
    .then((reply) => (reply.ok ? reply.json() : {}))
    .then((found) => { manifest = found; })
    .catch(() => {});

  function stop() {
    turn += 1;
    const done = finish;
    finish = null;
    audio?.pause();
    audio = null;
    window.speechSynthesis?.cancel();
    done?.("stopped");
  }

  // Resolves when the words have been said, or could not be, so captions can move on.
  async function play(text, { who = "app", rate = 1 } = {}) {
    stop();
    const mine = turn;
    await ready;
    if (mine !== turn) return "stopped";
    return new Promise((resolve) => {
      finish = resolve;
      const end = (how) => {
        if (finish !== resolve) return;
        finish = null;
        resolve(how);
      };
      const reading = () => setTimeout(() => end("silent"), 1000 + text.length * 60);
      const browser = () => {
        if (finish !== resolve) return;
        // The simulated child is never given the app's browser voice.
        if (who === "child" || !window.speechSynthesis || !speechSynthesis.getVoices().length) {
          reading();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(text);
        // Hindi lines are in Devanagari: give them a Hindi voice; everything else Indian English.
        utterance.lang = /[ऀ-ॿ]/.test(text) ? "hi-IN" : "en-IN";
        const fit = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-") === utterance.lang);
        if (fit) utterance.voice = fit;
        utterance.rate = 0.85 * rate;
        utterance.onend = () => end("browser");
        utterance.onerror = () => end("silent");
        speechSynthesis.speak(utterance);
      };
      const name = manifest[who]?.[text];
      if (!name) { browser(); return; }
      audio = new Audio(`/static/audio/${name}`);
      audio.playbackRate = rate;
      audio.onended = () => end("clip");
      audio.onerror = browser;
      audio.play().catch((error) => {
        if (error.name === "NotAllowedError") reading();   // no tap on the page yet
      });
    });
  }

  return {
    play,
    stop,
    pause() { audio?.pause(); window.speechSynthesis?.pause(); },
    resume() { audio?.play().catch(() => {}); window.speechSynthesis?.resume(); },
  };
})();
