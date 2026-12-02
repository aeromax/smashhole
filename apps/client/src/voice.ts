import { Room, RoomEvent, Track } from "livekit-client";
import { voiceConfig } from "@smashhole/shared";
import type { GameAudio } from "./audio";
import type { Session } from "./room";
import { activeGamepad } from "./controls";
import { IncomingVoice, measureVoice, radioClick, type VoicePosition } from "./voice-mix";

interface OutgoingVoice {
  gate: GainNode;
  destination: MediaStreamAudioDestinationNode;
  track: MediaStreamTrack;
}

interface VoicePose {
  position: VoicePosition;
  burning: boolean;
}
const captureOptions = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

export class VoiceChat {
  private room?: Room;
  private ticket?: string;
  private capture?: MediaStream;
  private proximity?: OutgoingVoice;
  private radio?: OutgoingVoice;
  private micSource?: MediaStreamAudioSourceNode;
  private micMeter?: AnalyserNode;
  private capturing = false;
  private readonly samples = new Float32Array(512);
  private readonly tracks = new Map<
    string,
    { identity: string; audio: IncomingVoice; detach: () => void }
  >();
  private readonly keys = new Set<string>();
  private readonly rows = new Map<
    string,
    { root: HTMLLIElement; name: HTMLSpanElement; signal: HTMLSpanElement; mute: HTMLButtonElement }
  >();
  private readonly levels = new Map<string, { volume: number; muted: boolean }>();
  private lastMeter = 0;
  private lastSpeech = -Infinity;
  private sendingRadio = false;
  private readonly panel = document.querySelector<HTMLElement>("#voice-panel")!;
  private readonly status = document.querySelector<HTMLElement>("#voice-status")!;
  private readonly join = document.querySelector<HTMLButtonElement>("#voice-join")!;
  private readonly mic = document.querySelector<HTMLButtonElement>("#voice-mic")!;
  private readonly test = document.querySelector<HTMLButtonElement>("#voice-test")!;
  private readonly mode = document.querySelector<HTMLSelectElement>("#voice-mode")!;
  private readonly volume = document.querySelector<HTMLInputElement>("#voice-volume")!;
  private readonly controls = document.querySelector<HTMLElement>("#voice-controls")!;
  private readonly meter = document.querySelector<HTMLMeterElement>("#mic-meter")!;
  private readonly meterRow = document.querySelector<HTMLElement>("#mic-meter-row")!;
  private readonly transmit = document.querySelector<HTMLElement>("#transmit")!;
  private readonly roster = document.querySelector<HTMLUListElement>("#voice-roster")!;

  constructor(
    private session: Session,
    private mixer: GameAudio,
  ) {
    this.mode.value = localStorage.getItem("voice-mode") === "ptt" ? "ptt" : "open";
    const savedVolume = localStorage.getItem("voice-volume");
    if (savedVolume !== null) this.volume.value = savedVolume;
    this.mode.onchange = () => {
      localStorage.setItem("voice-mode", this.mode.value);
      this.transmitVoice(false);
    };
    this.volume.oninput = () => {
      localStorage.setItem("voice-volume", this.volume.value);
      const voice = this.mixer.buses?.voice;
      if (voice) voice.gain.value = this.volume.valueAsNumber;
    };
    this.join.onclick = () => {
      if (this.room) this.disconnect();
      else void this.connect();
    };
    this.mic.onclick = () => {
      if (this.capture) this.stopMicrophone();
      else void this.startMicrophone();
    };
    this.test.onclick = () => {
      this.keys.clear();
      this.meterRow.hidden = !this.meterRow.hidden;
      this.test.textContent = this.meterRow.hidden ? "Test mic" : "Stop mic test";
      this.transmitVoice(false);
    };
    window.addEventListener("keydown", (e) => {
      if (e.code !== "KeyT" && e.code !== "KeyV") return;
      if (e.target instanceof HTMLElement && e.target.closest("input,select,textarea,[contenteditable]"))
        return;
      if (e.ctrlKey || e.altKey || e.metaKey || !this.capture) return;
      e.preventDefault();
      this.keys.add(e.code);
      this.transmitVoice(performance.now() - this.lastSpeech <= voiceConfig.voiceActivityHoldMs);
    });
    window.addEventListener("keyup", (e) => {
      if (this.keys.delete(e.code)) this.transmitVoice(false);
    });
    const release = () => {
      this.keys.clear();
      this.lastSpeech = -Infinity;
      this.transmitVoice(false);
    };
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) release();
    });
    session.onVoiceSeat = (ticket) => {
      if (!ticket) this.disconnect();
      this.ticket = ticket;
      this.panel.hidden = !ticket;
    };
    this.ticket = session.voiceSeat;
    this.panel.hidden = !this.ticket;
  }

  private async connect() {
    if (!this.ticket || this.room) return;
    const seat = this.ticket;
    const room = new Room();
    this.room = room;
    this.join.disabled = true;
    this.status.textContent = "Connecting voice…";
    room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
      const context = this.mixer.context,
        output = this.mixer.buses?.voice;
      if (this.room !== room || !context || !output || track.kind !== Track.Kind.Audio) return;
      const channel = publication.trackName;
      if (channel !== "radio" && channel !== "proximity") return;
      this.removeTrack(publication.trackSid);
      // Keep a muted media element attached for browsers that require media playback to activate the receiver.
      const element = document.createElement("audio");
      const stream = new MediaStream([track.mediaStreamTrack]);
      element.muted = true;
      element.autoplay = true;
      element.hidden = true;
      element.srcObject = stream;
      document.body.append(element);
      const audio = new IncomingVoice(context, output, stream, channel);
      this.tracks.set(publication.trackSid, {
        identity: participant.identity,
        audio,
        detach: () => {
          element.srcObject = null;
          element.remove();
        },
      });
    });
    room.on(RoomEvent.TrackUnsubscribed, (_, publication) => this.removeTrack(publication.trackSid));
    room.on(RoomEvent.Reconnecting, () => {
      if (this.room === room) this.status.textContent = "Reconnecting voice…";
    });
    room.on(RoomEvent.Reconnected, () => {
      if (this.room === room) this.status.textContent = "Voice connected";
    });
    room.on(RoomEvent.Disconnected, () => {
      if (this.room === room) this.disconnect("Voice disconnected");
    });
    try {
      await this.mixer.unlock();
      const response = await fetch("/api/voice-token", {
        method: "POST",
        headers: { Authorization: "Bearer " + seat },
      });
      if (!response.ok) throw new Error("Token request failed");
      const { url, token } = (await response.json()) as { url: string; token: string };
      if (this.room !== room) return;
      await room.connect(url, token);
      if (this.room !== room) return;
      this.mixer.buses!.voice.gain.value = this.volume.valueAsNumber;
      this.join.textContent = "Leave voice";
      this.controls.hidden = false;
      this.mic.hidden = false;
      this.status.textContent = "Voice connected";
      await this.startMicrophone();
    } catch {
      if (this.room === room) this.disconnect("Could not connect to the voice server.");
    } finally {
      if (this.room === room) this.join.disabled = false;
    }
  }

  private async startMicrophone() {
    const room = this.room,
      context = this.mixer.context;
    if (!room || !context || this.capture || this.capturing) return;
    this.capturing = true;
    this.mic.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: captureOptions });
      if (this.room !== room) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.capture = stream;
      const track = stream.getAudioTracks()[0];
      const meter = context.createAnalyser();
      this.micMeter = meter;
      meter.fftSize = this.samples.length;
      this.micSource = context.createMediaStreamSource(stream);
      this.micSource.connect(meter);
      // Each publication starts silent even if the SDK changes its track's enabled flag.
      const channel = (): OutgoingVoice => {
        const gate = context.createGain();
        gate.gain.value = 0;
        const destination = context.createMediaStreamDestination();
        meter.connect(gate).connect(destination);
        return { gate, destination, track: destination.stream.getAudioTracks()[0] };
      };
      const proximity = channel();
      this.proximity = proximity;
      const radio = channel();
      this.radio = radio;
      track.addEventListener("ended", () => {
        if (this.capture === stream) this.stopMicrophone("Microphone disconnected. Listening only.");
      });
      await room.localParticipant.publishTrack(proximity.track, {
        name: "proximity",
        source: Track.Source.Microphone,
        dtx: true,
      });
      if (this.capture !== stream) return;
      await room.localParticipant.publishTrack(radio.track, {
        name: "radio",
        source: Track.Source.Microphone,
        dtx: true,
      });
      if (this.capture !== stream) return;
      this.mic.textContent = "Turn mic off";
      this.test.hidden = false;
      this.status.textContent = "Voice connected";
    } catch (error) {
      console.warn("Microphone setup failed", error instanceof Error ? error.name : "unknown error");
      if (this.room === room) this.stopMicrophone("Microphone unavailable. Listening only.");
    } finally {
      if (this.room === room) {
        this.capturing = false;
        this.mic.disabled = false;
      }
    }
  }

  private stopMicrophone(message = "Microphone off. Listening only.") {
    for (const channel of [this.proximity, this.radio]) {
      if (!channel) continue;
      channel.gate.gain.value = 0;
      channel.gate.disconnect();
      channel.destination.disconnect();
      void this.room?.localParticipant.unpublishTrack(channel.track).catch(() => {});
      channel.track.stop();
    }
    this.proximity = undefined;
    this.radio = undefined;
    for (const track of this.capture?.getTracks() ?? []) track.stop();
    this.capture = undefined;
    this.micSource?.disconnect();
    this.micMeter?.disconnect();
    this.micSource = undefined;
    this.micMeter = undefined;
    this.keys.clear();
    this.lastSpeech = -Infinity;
    this.transmitVoice(false);
    this.mic.textContent = "Enable microphone";
    this.test.hidden = true;
    this.meterRow.hidden = true;
    this.test.textContent = "Test mic";
    this.meter.value = 0;
    this.status.textContent = message;
  }

  private disconnect(message = "") {
    const room = this.room;
    this.stopMicrophone();
    this.room = undefined;
    this.capturing = false;
    this.mic.disabled = false;
    void room?.disconnect().catch(() => {});
    for (const id of this.tracks.keys()) this.removeTrack(id);
    this.rows.clear();
    this.levels.clear();
    this.roster.replaceChildren();
    this.join.textContent = "Enable voice";
    this.join.disabled = false;
    this.mic.hidden = true;
    this.controls.hidden = true;
    this.status.textContent = message;
  }

  private removeTrack(id: string) {
    const entry = this.tracks.get(id);
    entry?.audio.dispose();
    entry?.detach();
    this.tracks.delete(id);
  }

  private transmitVoice(speaking: boolean) {
    const me = this.session.self;
    const ready =
      this.meterRow.hidden &&
      !!this.proximity &&
      !!this.radio &&
      !this.capturing &&
      !!me &&
      this.session.connected &&
      !document.hidden;
    const pad = ready ? activeGamepad() : undefined;
    const radio = ready && (this.keys.has("KeyT") || !!pad?.buttons[8]?.pressed);
    const push = this.keys.has("KeyV") || !!pad?.buttons[4]?.pressed;
    const nearby = ready && !!me?.alive && !radio && (this.mode.value === "ptt" ? push : speaking);
    if (this.proximity && !nearby) this.proximity.gate.gain.value = 0;
    if (this.radio && !radio) this.radio.gate.gain.value = 0;
    if (this.proximity && nearby) this.proximity.gate.gain.value = 1;
    if (this.radio && radio) this.radio.gate.gain.value = 1;
    if (radio !== this.sendingRadio && this.mixer.context && this.mixer.buses)
      radioClick(this.mixer.context, this.mixer.buses.voice, radio);
    this.sendingRadio = radio;
    this.transmit.hidden = !radio && !nearby;
    this.transmit.textContent = radio ? "Radio transmitting" : nearby ? "Proximity transmitting" : "";
  }

  private showDrivers(signals: Map<string, string>) {
    const drivers =
      this.session.state?.drivers.filter((driver) => driver.id !== this.session.self?.id) ?? [];
    for (const [id, row] of this.rows) {
      if (drivers.some((driver) => driver.id === id)) continue;
      row.root.remove();
      this.rows.delete(id);
    }
    for (const driver of drivers) {
      const level = this.levels.get(driver.id) ?? { volume: 1, muted: false };
      this.levels.set(driver.id, level);
      let row = this.rows.get(driver.id);
      if (!row) {
        const root = document.createElement("li"),
          name = document.createElement("span"),
          signal = document.createElement("span");
        root.className = "voice-row";
        name.textContent = driver.nickname;
        const mute = document.createElement("button");
        mute.type = "button";
        mute.onclick = () => {
          level.muted = !level.muted;
        };
        const label = document.createElement("label");
        label.textContent = driver.nickname + " volume";
        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = "0";
        slider.max = "1";
        slider.step = "0.05";
        slider.value = String(level.volume);
        slider.oninput = () => {
          level.volume = slider.valueAsNumber;
        };
        label.append(slider);
        name.append(signal);
        root.append(name, mute, label);
        row = { root, name, signal, mute };
        this.rows.set(driver.id, row);
        this.roster.append(root);
      }
      const action = (level.muted ? "Unmute " : "Mute ") + driver.nickname;
      if (row.mute.textContent !== action) row.mute.textContent = action;
      const signal = signals.get(driver.id);
      const label = signal ? " · " + signal : "";
      if (row.signal.textContent !== label) row.signal.textContent = label;
    }
  }

  update(
    now: number,
    ear: VoicePosition,
    forward: VoicePosition,
    up: VoicePosition,
    pose: (id: string) => VoicePose | undefined,
  ) {
    const context = this.mixer.context;
    if (!this.room || !context) return;
    const listener = context.listener;
    listener.positionX.value = ear.x;
    listener.positionY.value = ear.y;
    listener.positionZ.value = ear.z;
    listener.forwardX.value = forward.x;
    listener.forwardY.value = forward.y;
    listener.forwardZ.value = forward.z;
    listener.upX.value = up.x;
    listener.upY.value = up.y;
    listener.upZ.value = up.z;
    if (now - this.lastMeter < 30) return;
    this.lastMeter = now;
    const micLevel = this.micMeter ? measureVoice(this.micMeter, this.samples) : 0;
    if (micLevel >= voiceConfig.voiceActivityLevel) this.lastSpeech = now;
    if (!this.meterRow.hidden) this.meter.value = Math.min(1, micLevel * 4);
    this.transmitVoice(now - this.lastSpeech <= voiceConfig.voiceActivityHoldMs);
    const signals = new Map<string, string>();
    for (const { identity, audio } of this.tracks.values()) {
      const source = pose(identity);
      const level = this.levels.get(identity);
      const driver = this.session.state?.drivers.find((driver) => driver.id === identity);
      const volume = !driver?.online || level?.muted ? 0 : (level?.volume ?? 1);
      const position = driver?.alive ? source?.position : undefined;
      const active = audio.update(position, ear, volume, source?.burning ?? false, now);
      if (active && (audio.channel === "radio" || !signals.has(identity)))
        signals.set(identity, audio.channel === "radio" ? "Radio" : "Talking");
    }
    this.showDrivers(signals);
  }
}
