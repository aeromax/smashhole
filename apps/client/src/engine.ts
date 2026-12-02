// Four-cylinder, four-stroke engine: two ignition pulses per crank revolution.
export function engineAudio(button: HTMLButtonElement) {
  let context: AudioContext | undefined;
  let pulse: OscillatorNode;
  let filter: BiquadFilterNode;
  let volume: GainNode;
  let muted = false;
  function unlock() {
    if (muted) return;
    if (!context) {
      context = new AudioContext();
      pulse = context.createOscillator();
      pulse.type = "sawtooth";
      filter = context.createBiquadFilter();
      filter.type = "lowpass";
      volume = context.createGain();
      volume.gain.value = 0;
      pulse.connect(filter).connect(volume).connect(context.destination);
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
    update(rpm: number, throttle: number) {
      if (!context) return;
      const now = context.currentTime;
      pulse.frequency.setTargetAtTime(rpm / 30, now, 0.04);
      filter.frequency.setTargetAtTime(170 + rpm / 7 + throttle * 500, now, 0.07);
      volume.gain.setTargetAtTime(muted ? 0 : 0.035 + throttle * 0.035, now, 0.04);
    },
  };
}
