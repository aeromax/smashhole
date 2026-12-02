/// <reference types="vite/client" />
import { Client, type Room } from "@colyseus/sdk";
import {
  config,
  vehicleFor,
  type Vehicle,
  modeNames,
  isMode,
  pack,
  unpack,
  type Frame,
  type Lobby,
  type Strike,
  type Hit,
} from "@smashhole/shared";

import { carCatalog, loadCar } from "./car-storage";

export class Session {
  private readonly models = new Map<string, Vehicle>([["pit-sedan", vehicleFor()]]);
  private readonly carLoads = new Map<string, Promise<Vehicle>>();
  vehicle(id: string) { return this.models.get(id) ?? vehicleFor(); }
  private loadVehicle(id: string) {
    if (this.models.has(id)) return Promise.resolve(this.vehicle(id));
    const pending = this.carLoads.get(id);
    if (pending) return pending;
    const load = loadCar(id).then((car) => {
      const vehicle = vehicleFor(car);
      this.models.set(id, vehicle);
      return vehicle;
    }).finally(() => this.carLoads.delete(id));
    this.carLoads.set(id, load);
    return load;
  }
  room?: Room;
  state?: Lobby;
  connected = false;
  voiceSeat?: string;
  onVoiceSeat?: (ticket?: string) => void;
  clockOffset = 0;
  onState?: () => void;
  onFrame?: (id: string, f: Frame) => void;
  onStrike?: (s: Strike) => void;
  get self() {
    return this.state?.drivers.find((p) => p.id === this.room?.sessionId);
  }
  constructor(practice?: Vehicle, soloOnly = false) {
    if (practice?.prepared) this.models.set(practice.prepared.id, practice);
    const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const dialog = el<HTMLDialogElement>("rooms"),
      form = el<HTMLFormElement>("join-form");
    const nick = el<HTMLInputElement>("nickname"),
      pass = el<HTMLInputElement>("password"),
      code = el<HTMLInputElement>("code"),
      paint = el<HTMLInputElement>("paint");
    const carMenu = el<HTMLSelectElement>("room-car");
    if (soloOnly) return;
    void carCatalog().then((entries) => {
      for (const entry of entries) if (entry.id !== "pit-sedan") carMenu.add(new Option(entry.name, entry.id));
      const selected = practice?.prepared?.id ?? localStorage.getItem("room-car");
      if (selected && entries.some((entry) => entry.id === selected)) carMenu.value = selected;
    }).catch(() => {});
    nick.value = localStorage.getItem("driver-name") ?? "";
    paint.value = localStorage.getItem("driver-paint") ?? "#ea6627";
    pass.value = localStorage.getItem("room-password") ?? "";
    const invite = location.pathname.match(/^\/r\/([a-f0-9]{10})\/?$/i)?.[1];
    code.value = invite?.toUpperCase() ?? "";
    const status = el("status"),
      info = el("room-info"),
      panel = el("match"),
      joinError = el("join-error");
    const ready = el<HTMLButtonElement>("ready"),
      start = el<HTMLButtonElement>("start"),
      free = el<HTMLButtonElement>("free");
    const mode = el<HTMLSelectElement>("mode");
    for (const [value, name] of Object.entries(modeNames)) mode.add(new Option(name, value));
    const render = () => {
      const s = this.state,
        me = this.self;
      if (!s || !me) return;
      const host = me.id === s.host;
      const title =
        s.phase === "free"
          ? "Free Roam"
          : s.phase === "results"
            ? s.winner
              ? s.winner + (s.mode === "infection" ? " win" : " wins round " + s.round)
              : "Round drawn"
            : modeNames[s.mode] + " · Round " + s.round;
      status.textContent = this.connected ? title : "Reconnecting…";
      info.textContent = this.room?.roomId ?? "";
      el("round-status").textContent = title;
      el("roster").replaceChildren(
        ...s.drivers.map((p) => {
          const li = document.createElement("li");
          li.textContent =
            p.nickname +
            (p.id === s.host ? " · Host" : "") +
            (p.role === "infected" ? " · Infected" : p.role === "juggernaut" ? " · Juggernaut" : "") +
            " · " +
            (!p.online ? "Reconnecting" : !p.alive ? "Out" : p.ready ? "Ready" : "Driving") +
            " · " +
            (s.mode === "flag" ? p.score.toFixed(1) : p.score) +
            " pts";
          li.style.borderLeftColor = p.paint;
          return li;
        }),
      );
      ready.hidden = s.phase === "derby";
      ready.textContent = me.ready ? "Unready" : "Ready";
      start.hidden = !host || s.phase === "derby";
      start.disabled = s.drivers.length < 2 || s.drivers.some((p) => !p.online || !p.ready);
      el("mode-picker").hidden = !host || s.phase === "derby" || (s.phase === "results" && !s.finished);
      if (s.phase === "derby") mode.value = s.mode;
      const labelStart = () => {
        start.textContent =
          s.phase === "results" && !s.finished
            ? "Next round"
            : mode.value === "derby"
              ? "Start Derby"
              : "Start " + modeNames[isMode(mode.value) ? mode.value : "derby"];
      };
      labelStart();
      mode.onchange = labelStart;
      free.hidden = !host || s.phase === "free";
      el("retire").hidden = !me.alive || s.phase !== "derby";
    };
    const multiplayer = el<HTMLButtonElement>("multiplayer");
    multiplayer.onclick = () => dialog.showModal();
    multiplayer.disabled = false;
    el("close-rooms").onclick = () => dialog.close();
    if (invite) dialog.showModal();
    ready.onclick = () => this.room?.send("ready", !this.self?.ready);
    start.onclick = () => {
      this.room?.send("start", mode.value);
      dialog.close();
    };
    free.onclick = () => this.room?.send("free");
    el("retire").onclick = () => {
      this.room?.send("wreck", this.self?.life);
      dialog.close();
    };
    el("leave").onclick = () => {
      void this.room?.leave();
    };
    el("copy").onclick = async () => {
      const url = new URL("/r/" + this.room?.roomId, location.origin).href;
      try {
        await navigator.clipboard.writeText(url);
        el("copy").textContent = "Copied";
      } catch {
        info.textContent = url;
      }
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (this.room) return;
      if (!window.isSecureContext) {
        joinError.textContent = "Open the invite over HTTPS, or use localhost.";
        return;
      }
      const submit = form.querySelector("button")!;
      submit.disabled = true;
      joinError.textContent = "";
      try {
        const origin = location.origin.replace(/^http/, "ws");
        const client = new Client(import.meta.env.DEV ? origin + "/ws" : origin);
        const options = { nickname: nick.value.trim(), password: pass.value, paint: paint.value, carId: carMenu.value };
        await this.loadVehicle(options.carId);
        const id = code.value.trim().toUpperCase();
        const room = id
          ? await client.joinById(id, options)
          : await client.create(config.room.id, options);
        this.room = room;
        this.connected = true;
        localStorage.setItem("room-password", pass.value);
        localStorage.setItem("driver-name", options.nickname);
        localStorage.setItem("driver-paint", paint.value);
        localStorage.setItem("room-car", options.carId);
        history.replaceState(null, "", "/r/" + room.roomId);
        form.hidden = true;
        panel.hidden = false;
        dialog.close();
        room.onMessage("voice-seat", (ticket: string) => {
          this.voiceSeat = ticket;
          this.onVoiceSeat?.(ticket);
        });
        let pendingLobby: Lobby;
        room.onMessage("lobby", async (s: Lobby) => {
          pendingLobby = s;
          const missing = [...new Set(s.drivers.map((p) => p.carId).filter((id) => !this.models.has(id)))];
          if (missing.length) {
            try { await Promise.all(missing.map((id) => this.loadVehicle(id))); }
            catch {
              if (this.room === room && pendingLobby === s) {
                await room.leave();
                dialog.showModal();
                joinError.textContent = "Could not load a car from this room.";
              }
              return;
            }
            if (this.room !== room || pendingLobby !== s) return;
          }
          const prior = this.state?.phase;
          this.state = s;
          this.clockOffset = s.serverTime - Date.now();
          render();
          this.onState?.();
          if (missing.length) room.send("sync");
          if (s.phase === "results" && prior !== "results" && !dialog.open) dialog.showModal();
        });
        room.onMessage("snapshot", (m) => {
          const f = unpack(m.bytes);
          if (f) this.onFrame?.(m.id, f);
        });
        room.onMessage("impact", (m: Strike) => this.onStrike?.(m));
        room.onDrop(() => {
          this.connected = false;
          this.voiceSeat = undefined;
          this.onVoiceSeat?.();
          render();
        });
        room.onReconnect(() => {
          this.connected = true;
          room.send("sync");
        });
        room.onLeave(() => {
          this.room = undefined;
          this.state = undefined;
          this.connected = false;
          this.voiceSeat = undefined;
          this.onVoiceSeat?.();
          this.onState?.();
          panel.hidden = true;
          form.hidden = false;
          code.value = "";
          history.replaceState(null, "", "/");
          status.textContent = "Solo practice";
          dialog.close();
        });
        room.send("sync");
      } catch (err) {
        joinError.textContent = err instanceof Error ? err.message : "Could not join room.";
      } finally {
        submit.disabled = false;
      }
    };
  }
  frame(f: Frame) {
    if (this.connected) this.room?.send("snapshot", pack(f));
  }
  hit(hit: Hit, attacker: string) {
    if (this.connected) this.room?.send("impact", { life: this.self?.life, hit, attacker });
  }
}
