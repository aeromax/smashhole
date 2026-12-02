import type { GameAudio } from "./audio";
// Four-cylinder, four-stroke engine: two ignition pulses per crank revolution.
export function engineAudio(button: HTMLButtonElement, mixer: GameAudio) {
  let context: AudioContext | undefined;
  let pulse: OscillatorNode;
  let filter: BiquadFilterNode;
  let volume: GainNode;
  let muted = false;
  function unlock() {
    if (muted) return;
    if (!context) {
      void mixer.unlock().catch(() => {});
      context = mixer.context;
      if (!context || !mixer.buses) return;
      pulse = context.createOscillator();
      pulse.type = "sawtooth";
      filter = context.createBiquadFilter();
      filter.type = "lowpass";
      volume = context.createGain();
      volume.gain.value = 0;
      pulse.connect(filter).connect(volume).connect(mixer.buses.engine);
      pulse.start();
    }
    if (context.state === "suspended") void context.resume().catch(() => {});
  }
  button.addEventListener("click", () => {
    muted = !muted;
    button.textContent = muted ? "Sound off" : "Sound on";
    button.setAttribute("aria-pressed", String(!muted));
    unlock();
  });
  return {
    unlock,
    effect(strength: number, kind: "impact" | "boom" | "scrape" | "beep") {
      if (!context || context.state !== "running" || muted) return;
      const now = context.currentTime;
      const duration = kind === "boom" ? 1.1 : kind === "beep" ? 0.095 : kind === "scrape" ? 0.12 : 0.27;
      const gain = context.createGain();
      gain.gain.setValueAtTime(Math.max(0.005, strength * 0.26), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      if (mixer.buses) gain.connect(mixer.buses.sfx);
      const tone = context.createOscillator();
      tone.frequency.setValueAtTime(kind === "beep" ? 780 : kind === "boom" ? 95 : 150, now);
      if (kind !== "beep") tone.frequency.exponentialRampToValueAtTime(32, now + duration);
      tone.connect(gain);
      tone.start(now);
      tone.stop(now + duration);
      if (kind !== "beep") {
        const noise = context.createBuffer(
          1,
          Math.ceil(duration * context.sampleRate),
          context.sampleRate,
        );
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++)
          samples[i] = (Math.random() * 2 - 1) * Math.exp((-4 * i) / samples.length);
        const source = context.createBufferSource();
        source.buffer = noise;
        const grit = context.createBiquadFilter();
        grit.type = kind === "scrape" ? "highpass" : "lowpass";
        grit.frequency.value = kind === "boom" ? 670 : 2700;
        source.connect(grit).connect(gain);
        source.start(now);
      }
    },
    update(rpm: number, throttle: number) {
      if (!context) return;
      const now = context.currentTime;
      pulse.frequency.setTargetAtTime(rpm / 30, now, 0.04);
      filter.frequency.setTargetAtTime(170 + rpm / 7 + throttle * 500, now, 0.07);
      volume.gain.setTargetAtTime(muted || rpm === 0 ? 0 : 0.035 + throttle * 0.035, now, 0.04);
    },
  };
}
