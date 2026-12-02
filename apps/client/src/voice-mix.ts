import { voiceConfig } from "@smashhole/shared";

export interface VoicePosition {
  x: number;
  y: number;
  z: number;
}
export type VoiceChannel = "proximity" | "radio";

export function proximityGain(distance: number) {
  return Math.max(
    0,
    Math.min(
      1,
      (voiceConfig.farDistance - distance) / (voiceConfig.farDistance - voiceConfig.nearDistance),
    ),
  );
}

export function measureVoice(analyser: AnalyserNode, samples: Float32Array<ArrayBuffer>) {
  analyser.getFloatTimeDomainData(samples);
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return Math.sqrt(energy / samples.length);
}

export function radioClick(context: AudioContext, output: AudioNode, transmitting: boolean) {
  const now = context.currentTime;
  const sound = context.createOscillator();
  const gain = context.createGain();
  sound.type = "triangle";
  sound.frequency.setValueAtTime(transmitting ? 1170 : 680, now);
  sound.frequency.exponentialRampToValueAtTime(transmitting ? 760 : 430, now + 0.04);
  gain.gain.setValueAtTime(0.045, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
  sound.connect(gain).connect(output);
  sound.onended = () => {
    sound.disconnect();
    gain.disconnect();
  };
  sound.start();
  sound.stop(now + 0.05);
}

export class IncomingVoice {
  private readonly source: MediaStreamAudioSourceNode;
  private readonly analyser: AnalyserNode;
  private readonly samples = new Float32Array(512);
  private readonly volume: GainNode;
  private readonly panner?: PannerNode;
  private readonly nodes: AudioNode[];
  private readonly crackle?: GainNode;
  private lastActive = -Infinity;
  private active = false;

  constructor(
    private context: AudioContext,
    private output: GainNode,
    track: MediaStreamTrack,
    readonly channel: VoiceChannel,
  ) {
    this.source = context.createMediaStreamSource(new MediaStream([track]));
    this.analyser = context.createAnalyser();
    this.analyser.fftSize = this.samples.length;
    this.volume = context.createGain();
    this.volume.gain.value = 0;
    this.source.connect(this.analyser);
    this.nodes = [this.source, this.analyser, this.volume];
    if (channel === "radio") {
      const lowCut = new BiquadFilterNode(context, {
        type: "highpass",
        frequency: voiceConfig.radioLowHz,
      });
      const highCut = new BiquadFilterNode(context, {
        type: "lowpass",
        frequency: voiceConfig.radioHighHz,
      });
      const distortion = new WaveShaperNode(context, {
        curve: Float32Array.from({ length: 256 }, (_, i) => Math.tanh(2.6 * (i / 127.5 - 1))),
      });
      this.analyser
        .connect(lowCut)
        .connect(highCut)
        .connect(distortion)
        .connect(this.volume)
        .connect(output);
      this.nodes.push(lowCut, highCut, distortion);
    } else {
      this.panner = new PannerNode(context, { panningModel: "HRTF", rolloffFactor: 0 });
      this.crackle = context.createGain();
      this.crackle.gain.value = 1;
      this.analyser.connect(this.crackle).connect(this.panner).connect(this.volume).connect(output);
      this.nodes.push(this.crackle, this.panner);
    }
  }

  update(
    position: VoicePosition | undefined,
    ear: VoicePosition,
    volume: number,
    burning: boolean,
    now: number,
  ) {
    let gain = volume;
    if (this.panner && this.crackle) {
      gain *= position
        ? proximityGain(Math.hypot(position.x - ear.x, position.y - ear.y, position.z - ear.z))
        : 0;
      if (position) {
        this.panner.positionX.value = position.x;
        this.panner.positionY.value = position.y;
        this.panner.positionZ.value = position.z;
      }
      // Brief amplitude dropouts give an on-fire driver's signal a crackly edge.
      this.crackle.gain.setTargetAtTime(
        burning && Math.random() < 0.24 ? 0.28 : 1,
        this.context.currentTime,
        0.009,
      );
    }
    this.volume.gain.setTargetAtTime(gain, this.context.currentTime, 0.025);
    if (measureVoice(this.analyser, this.samples) >= voiceConfig.voiceActivityLevel)
      this.lastActive = now;
    const active = now - this.lastActive < voiceConfig.voiceActivityHoldMs;
    if (this.channel === "radio" && active !== this.active && gain > 0)
      radioClick(this.context, this.volume, active);
    this.active = active;
    return active;
  }

  dispose() {
    for (const node of this.nodes) node.disconnect();
  }
}
