import { Damage } from "@smashhole/damage";
import {
  config,
  fireRadius,
  rules,
  type Driver,
  type Frame,
  type Hit,
  type Lobby,
} from "@smashhole/shared";
type Entry = Driver & {
  damage: Damage;
  hits: Hit[];
  frame?: Frame;
  respawn: number;
  attacker: string;
  hitTime: number;
};
export class Match {
  readonly cars = new Map<string, Entry>();
  host = "";
  phase: Lobby["phase"] = "free";
  round = 0;
  ends = 0;
  winner = "";
  finished = false;
  private serial = 0;
  join(id: string, nickname: string, paint: string) {
    const slots = new Set(Array.from(this.cars.values(), (p) => p.slot));
    let slot = 0;
    while (slots.has(slot)) slot++;
    this.cars.set(id, {
      id,
      nickname,
      paint,
      slot,
      life: ++this.serial,
      alive: this.phase === "free",
      online: true,
      ready: false,
      wins: 0,
      score: 0,
      damage: new Damage(),
      hits: [],
      respawn: 0,
      attacker: "",
      hitTime: 0,
    });
    if (!this.host) this.host = id;
  }
  state(now = Date.now()): Lobby {
    return {
      host: this.host,
      phase: this.phase,
      round: this.round,
      ends: this.ends,
      winner: this.winner,
      finished: this.finished,
      serverTime: now,
      drivers: Array.from(
        this.cars.values(),
        ({ id, nickname, paint, slot, life, ready, alive, online, wins, score }) => ({
          id,
          nickname,
          paint,
          slot,
          life,
          ready,
          alive,
          online,
          wins,
          score,
        }),
      ),
    };
  }
  private fresh(p: Entry) {
    Object.assign(p, {
      life: ++this.serial,
      alive: true,
      frame: undefined,
      damage: new Damage(),
      hits: [],
      respawn: 0,
      attacker: "",
      hitTime: 0,
    });
  }
  start(id: string, now: number) {
    const players = [...this.cars.values()];
    if (
      id !== this.host ||
      this.phase === "derby" ||
      players.length < 2 ||
      players.some((p) => !p.online || !p.ready)
    )
      return false;
    if (this.phase === "free" || this.finished) {
      this.round = 0;
      for (const p of players) {
        p.score = 0;
        p.wins = 0;
      }
    }
    this.round++;
    this.winner = "";
    this.finished = false;
    this.phase = "derby";
    this.ends = now + rules.derby.roundMs;
    for (const p of players) this.fresh(p);
    return true;
  }
  free(id: string) {
    if (id !== this.host || this.phase === "free") return false;
    this.phase = "free";
    this.round = 0;
    this.ends = 0;
    this.finished = false;
    this.winner = "";
    for (const p of this.cars.values()) {
      this.fresh(p);
      p.ready = false;
      p.score = 0;
      p.wins = 0;
    }
    return true;
  }
  impact(id: string, life: number, hit: Hit, attacker: string, now: number) {
    const p = this.cars.get(id);
    if (!p || p.life !== life || !p.online || !p.alive || this.phase === "results") return null;
    if (!p.damage.apply(hit).length) return null;
    if (attacker !== id && this.cars.get(attacker)?.alive) {
      p.attacker = attacker;
      p.hitTime = now;
    }
    p.hits.push(hit);
    return { id, life, index: p.hits.length, hit };
  }
  wreck(id: string, life: number, now: number) {
    const p = this.cars.get(id);
    if (!p || p.life !== life || !p.alive || this.phase === "results") return false;
    p.alive = false;
    if (this.phase === "free") p.respawn = now + rules.free.respawnMs;
    else {
      const killer = this.cars.get(p.attacker);
      if (killer && now - p.hitTime <= rules.derby.creditMs) killer.score += rules.derby.wreckPoints;
      this.resolve(now);
    }
    return true;
  }
  leave(id: string, now: number) {
    this.cars.delete(id);
    if (id === this.host)
      this.host =
        [...this.cars.values()].find((x) => x.online)?.id ?? this.cars.keys().next().value ?? "";
    this.resolve(now);
  }
  private resolve(now: number) {
    if (this.phase !== "derby") return false;
    const alive = [...this.cars.values()].filter((p) => p.alive);
    if (alive.length > 1 && now < this.ends) return false;
    const hp = (p: Entry) => p.damage.engine + [...p.damage.health.values()].reduce((a, b) => a + b, 0);
    const winner = alive.sort((a, b) => hp(b) - hp(a) || a.slot - b.slot)[0];
    if (winner) {
      winner.score += rules.derby.winPoints;
      winner.wins++;
    }
    this.winner = winner?.nickname ?? "";
    this.phase = "results";
    this.finished =
      this.round >= rules.derby.maxRounds || (!!winner && winner.wins >= rules.derby.roundWins);
    return true;
  }
  tick(now: number) {
    let dirty = false;
    if (this.phase === "free") {
      for (const p of this.cars.values())
        if (p.online && p.respawn && p.respawn <= now) {
          this.fresh(p);
          dirty = true;
        }
    } else if (this.phase === "derby") {
      if (now >= this.ends) return this.resolve(now);
      const radius = fireRadius(this.ends - now);
      if (radius < 1)
        for (const p of this.cars.values()) {
          if (!p.frame || !p.alive || !p.online) continue;
          const [x, , z] = p.frame.p;
          if (Math.hypot(x / (config.arena.length / 2), z / (config.arena.width / 2)) > radius) {
            dirty = this.wreck(p.id, p.life, now) || dirty;
            if (this.phase !== "derby") break;
          }
        }
    }
    return dirty;
  }
}
