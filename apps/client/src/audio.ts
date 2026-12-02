export class GameAudio {
  context?: AudioContext;
  buses?: Record<"engine" | "sfx" | "announcer" | "voice", GainNode>;

  async unlock() {
    if (!this.context) {
      const context = new AudioContext();
      this.context = context;
      const bus = () => context.createGain();
      const buses = { engine: bus(), sfx: bus(), announcer: bus(), voice: bus() };
      for (const channel of Object.values(buses)) channel.connect(context.destination);
      this.buses = buses;
    }
    if (this.context.state === "suspended") await this.context.resume();
    return this.context;
  }
}
