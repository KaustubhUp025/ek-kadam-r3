// A fake microphone for Playwright: a Web Audio bus with a faint noise floor; clips are played into it.
export const MIC = `(() => {
  const ctx = new AudioContext();
  const bus = ctx.createGain();
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.003;
  const floor = ctx.createBufferSource();
  floor.buffer = noise; floor.loop = true; floor.connect(bus); floor.start();
  // A fresh stream each time: the app stops the tracks at the end of every turn.
  navigator.mediaDevices.getUserMedia = async () => {
    await ctx.resume();
    const dest = ctx.createMediaStreamDestination();
    bus.connect(dest);
    return dest.stream;
  };
  window.__playClip = async (url) => {
    await ctx.resume();
    const data = await (await fetch(url)).arrayBuffer();
    const clip = await ctx.decodeAudioData(data);
    const source = ctx.createBufferSource();
    source.buffer = clip; source.connect(bus); source.start();
    return new Promise((done) => { source.onended = () => done(clip.duration); });
  };
})();`;
