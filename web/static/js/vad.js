// One listening segment: records audio, notices pauses, and (when there is no
// AI service) asks the browser for a live transcript.
class Listener {
  constructor({ useBrowserSpeech, onPause, onError }) {
    this.useBrowserSpeech = useBrowserSpeech;
    this.onPause = onPause;          // called about 4x a second with silent milliseconds
    this.onError = onError;
    this.active = false;
    this.chunks = [];
    this.finalText = "";
    this.interimText = "";
    this.heardSpeech = false;
  }

  get text() { return `${this.finalText} ${this.interimText}`.trim(); }

  async start() {
    this.active = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(
        { audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (error) {
      this.onError?.("The microphone is not available. You can type or tap instead.");
      return false;
    }
    if (!this.active) { this.release(); return false; }
    this.context = new AudioContext();
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 1024;
    this.context.createMediaStreamSource(this.stream).connect(this.analyser);
    this.samples = new Float32Array(this.analyser.fftSize);
    this.floor = 0.01;
    this.quietSince = performance.now();
    this.record();
    if (this.useBrowserSpeech) this.recognise();
    this.timer = setInterval(() => this.measure(), 100);
    return true;
  }

  // Stop taking words in while the app speaks. reset() starts listening again.
  hold() {
    this.held = true;
    window.dispatchEvent(new CustomEvent("ek:level", { detail: { level: 0, speaking: false } }));
    if (this.recorder?.state === "recording") this.recorder.stop();
    const old = this.recognition;
    this.recognition = null;
    old?.abort();
  }

  measure() {
    if (this.held) return;
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const sample of this.samples) sum += sample * sample;
    const level = Math.sqrt(sum / this.samples.length);
    const speaking = level > Math.max(0.015, this.floor * 2.5);
    // For the voice bar: how far above the room's noise the voice is.
    window.dispatchEvent(new CustomEvent("ek:level", { detail: { level: Math.max(0, level - this.floor), speaking } }));
    if (speaking) {
      this.heardSpeech = true;
      this.quietSince = performance.now();
    } else {
      this.floor = this.floor * 0.95 + level * 0.05;  // follow the room noise
    }
    this.onPause?.(speaking ? 0 : performance.now() - this.quietSince, this.heardSpeech);
  }

  record() {
    this.chunks = [];
    if (!window.MediaRecorder) return;
    this.recorder = new MediaRecorder(this.stream);
    this.recorder.ondataavailable = (event) => event.data.size && this.chunks.push(event.data);
    this.recorder.start(250);
  }

  blob() {
    return this.chunks.length ? new Blob(this.chunks, { type: this.chunks[0].type }) : null;
  }

  recognise() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return;
    const recognition = new Recognition();
    recognition.lang = "en-IN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      if (this.recognition !== recognition) return;
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const words = event.results[i][0].transcript;
        if (event.results[i].isFinal) this.finalText += ` ${words}`;
        else interim += words;
      }
      this.interimText = interim;
      this.heardSpeech = true;
    };
    // Chrome ends recognition after silence; children pause, so start again.
    recognition.onend = () => {
      if (this.active && this.recognition === recognition && !this.failed) {
        try { recognition.start(); } catch { /* already running */ }
      }
    };
    recognition.onerror = (event) => {
      if (["network", "not-allowed", "service-not-allowed", "audio-capture"].includes(event.error)) {
        if (!this.failed) this.onError?.("Speech to text is not working. You can type or tap instead.");
        this.failed = true;
      }
    };
    this.recognition = recognition;
    try { recognition.start(); } catch { /* unsupported */ }
  }

  // Forget what has been said so far, keep the microphone open.
  reset() {
    if (!this.active || !this.stream) return;
    this.held = false;
    this.finalText = "";
    this.interimText = "";
    this.heardSpeech = false;
    this.quietSince = performance.now();
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.record();
    const old = this.recognition;
    this.recognition = null;
    old?.abort();
    if (this.useBrowserSpeech) this.recognise();
  }

  release() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.context?.close().catch(() => {});
  }

  stop() {
    this.active = false;
    clearInterval(this.timer);
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.recognition?.abort();
    this.recognition = null;
    this.release();
  }
}
