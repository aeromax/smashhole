import { Damage } from "@smashhole/damage";
import {
  config,
  fireRadius,
  rules,
  type Driver,
  type Vehicle,
  type Frame,
  type Hit,
  type Lobby,
  type Mode,
  type Objective,
  type V3,
} from "@smashhole/shared";
type Entry = Driver & {
  damage: Damage;
  selectedCar: string;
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
  mode: Mode = "derby";
  private started = 0;
  private transferAt = -Infinity;
  private scoredAt = 0;
  private protectionUntil = 0;
  private previousHolder = "";
  private bombDue = 0;
  private objective: Objective = this.blankObjective();
  private serial = 0;

  constructor(private readonly random = Math.random, readonly vehicles = new Map<string, Vehicle>()) {}

  private blankObjective(): Objective {
    return {
      holder: "",
      flagAt: [0, 0, 0],
      availableAt: 0,
      bombWarning: 0,
      plateRadius: rules.sumo.radius,
      lastSurvivor: "",
    };
  }

  private alive() {
    return [...this.cars.values()].filter((p) => p.alive);
  }

  private pick(players: Entry[]) {
    return players[Math.floor(this.random() * players.length)];
  }

  private assignBomb(now: number) {
    this.objective.holder = this.pick(this.alive())?.id ?? "";
    this.previousHolder = "";
    this.protectionUntil = 0;
    this.objective.bombWarning = 0;
    this.bombDue =
      now + rules.bomb.minFuseMs + this.random() * (rules.bomb.maxFuseMs - rules.bomb.minFuseMs);
  }

  private scoreFlag(now: number) {
    const carrier = this.cars.get(this.objective.holder);
    const until = Math.min(now, this.ends);
    if (carrier)
      carrier.score += (Math.max(0, until - this.scoredAt) / 1000) * rules.flag.pointsPerSecond;
    this.scoredAt = until;
  }

  private dropFlag(position: V3 | undefined, now: number) {
    this.scoreFlag(now);
    this.objective.holder = "";
    this.objective.flagAt = position ? [position[0], 0, position[2]] : [0, 0, 0];
    this.objective.availableAt = now + rules.flag.dropMs;
  }

  // The room processes collisions serially. A committed transfer changes the holder before the next claim.
  claim(attacker: string, victim: string, victimLife: number, impulse: number, now: number) {
    if (this.phase !== "derby" || (this.ends && now >= this.ends)) return false;
    if (
      (this.mode === "flag" || this.mode === "bomb") &&
      now - this.transferAt < rules.network.claimWindowMs
    )
      return false;
    const from = this.cars.get(attacker),
      to = this.cars.get(victim);
    if (
      !from?.alive ||
      !from.online ||
      !to?.alive ||
      !to.online ||
      to.life !== victimLife ||
      from === to
    )
      return false;
    if (
      this.mode === "flag" &&
      this.objective.holder === victim &&
      impulse >= rules.flag.stealImpulse &&
      now >= this.protectionUntil
    ) {
      this.scoreFlag(now);
      this.objective.holder = attacker;
      this.transferAt = now;
      this.protectionUntil = now + rules.flag.immunityMs;
      return true;
    }
    if (
      this.mode === "bomb" &&
      this.objective.holder === attacker &&
      now < this.bombDue &&
      impulse >= rules.bomb.passImpulse &&
      (victim !== this.previousHolder || now >= this.protectionUntil)
    ) {
      this.objective.holder = victim;
      this.transferAt = now;
      this.previousHolder = attacker;
      this.protectionUntil = now + rules.bomb.noReturnMs;
      return true;
    }
    if (
      this.mode === "infection" &&
      from.role === "infected" &&
      to.role !== "infected" &&
      impulse >= rules.infection.infectImpulse
    ) {
      this.infect(to, now);
      return true;
    }
    return false;
  }

  private infect(player: Entry, now: number) {
    player.role = "infected";
    if (!player.alive) this.fresh(player);
    this.resolve(now);
  }

  private end(winner: Entry | undefined, points = 0) {
    if (winner) {
      winner.score += points;
      winner.wins++;
    }
    this.winner = winner?.nickname ?? "";
    this.phase = "results";
    const series = this.mode === "derby" ? rules.derby : this.mode === "sumo" ? rules.sumo : undefined;
    this.finished =
      !series || this.round >= series.maxRounds || (!!winner && winner.wins >= series.roundWins);
    return true;
  }

  private topScore() {
    return [...this.cars.values()].sort((a, b) => b.score - a.score || a.slot - b.slot)[0];
  }
  join(id: string, nickname: string, paint: string, carId = "pit-sedan") {
    const slots = new Set(Array.from(this.cars.values(), (p) => p.slot));
    let slot = 0;
    while (slots.has(slot)) slot++;
    this.cars.set(id, {
      id,
      nickname,
      paint,
      selectedCar: carId,
      carId,
      slot,
      life: ++this.serial,
      alive: this.phase === "free",
      online: true,
      ready: false,
      wins: 0,
      role: "driver",
      score: 0,
      damage: new Damage(this.vehicles.get(carId)?.damage),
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
      mode: this.mode,
      objective: { ...this.objective },
      round: this.round,
      ends: this.ends,
      winner: this.winner,
      finished: this.finished,
      serverTime: now,
      drivers: Array.from(
        this.cars.values(),
        ({ id, nickname, paint, carId, slot, life, ready, alive, online, wins, score, role }) => ({
          id,
          nickname,
          paint,
          carId,
          slot,
          life,
          ready,
          alive,
          online,
          wins,
          score,
          role,
        }),
      ),
    };
  }
  private fresh(p: Entry) {
    const carId = this.phase === "derby" && this.mode === "juggernaut"
      ? (p.role === "juggernaut" ? "municipal-menace" : "shitbox-deluxe") : p.selectedCar;
    Object.assign(p, {
      carId,
      life: ++this.serial,
      alive: true,
      frame: undefined,
      damage: new Damage(this.vehicles.get(carId)?.damage),
      hits: [],
      respawn: 0,
      attacker: "",
      hitTime: 0,
    });
  }
  start(id: string, now: number, mode: Mode = this.mode) {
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
    if (this.phase === "free" || this.finished) this.mode = mode;
    this.round++;
    this.started = now;
    this.transferAt = -Infinity;
    this.scoredAt = now;
    this.protectionUntil = 0;
    this.objective = this.blankObjective();
    this.winner = "";
    this.finished = false;
    this.phase = "derby";
    const duration = this.mode === "bomb" || this.mode === "sumo" ? 0 : rules[this.mode].roundMs;
    this.ends = duration ? now + duration : 0;
    for (const p of players) p.role = "driver";
    if (this.mode === "flag") this.objective.availableAt = now + rules.flag.countdownMs;
    if (this.mode === "bomb") this.assignBomb(now);
    if (this.mode === "juggernaut" || this.mode === "infection") {
      const chosen = this.pick(players);
      chosen.role = this.mode === "juggernaut" ? "juggernaut" : "infected";
      if (this.mode === "juggernaut") this.objective.holder = chosen.id;
    }
    for (const p of players) this.fresh(p);
    return true;
  }
  free(id: string) {
    if (id !== this.host || this.phase === "free") return false;
    this.phase = "free";
    this.mode = "derby";
    this.objective = this.blankObjective();
    this.round = 0;
    this.ends = 0;
    this.finished = false;
    this.winner = "";
    for (const p of this.cars.values()) {
      this.fresh(p);
      p.role = "driver";
      p.ready = false;
      p.score = 0;
      p.wins = 0;
    }
    return true;
  }
  impact(id: string, life: number, hit: Hit, attacker: string, now: number) {
    const p = this.cars.get(id);
    if (!p || p.life !== life || !p.online || !p.alive || this.phase === "results") return null;
    const multiplier =
      this.phase === "derby" && this.mode === "sumo"
        ? rules.sumo.damageMultiplier
        : p.role === "juggernaut"
          ? 1 / rules.juggernaut.healthMultiplier
          : 1;
    hit = { ...hit, magnitude: hit.magnitude * multiplier };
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
    const killer = this.cars.get(p.attacker);
    const credit = killer && now - p.hitTime <= rules.derby.creditMs ? killer : undefined;
    if (
      this.phase === "free" ||
      this.mode === "flag" ||
      this.mode === "juggernaut" ||
      p.role === "infected"
    )
      p.respawn = now + rules.free.respawnMs;
    if (this.phase === "derby") {
      if (this.mode === "derby" && credit) credit.score += rules.derby.wreckPoints;
      if (this.mode === "flag" && this.objective.holder === id) this.dropFlag(p.frame?.p, now);
      if (this.mode === "bomb" && this.objective.holder === id) this.assignBomb(now);
      if (this.mode === "infection" && p.role !== "infected") this.infect(p, now);
      if (this.mode === "juggernaut") {
        if (credit?.role === "juggernaut") credit.score += rules.juggernaut.wreckPoints;
        if (p.role === "juggernaut" && credit?.alive) {
          p.role = "driver";
          credit.role = "juggernaut";
          this.fresh(credit);
          credit.score += rules.juggernaut.takeoverPoints;
          this.objective.holder = credit.id;
        }
      }
      this.resolve(now);
    }
    return true;
  }
  leave(id: string, now: number) {
    const player = this.cars.get(id);
    if (this.phase === "derby" && this.mode === "flag" && this.objective.holder === id)
      this.dropFlag(player?.frame?.p, now);
    this.cars.delete(id);
    if (this.phase === "derby" && this.objective.holder === id) {
      if (this.mode === "bomb") this.assignBomb(now);
      if (this.mode === "juggernaut") {
        const replacement = this.pick(this.alive());
        this.objective.holder = replacement?.id ?? "";
        if (replacement) {
          replacement.role = "juggernaut";
          this.fresh(replacement);
        }
      }
    }
    if (id === this.host)
      this.host =
        [...this.cars.values()].find((x) => x.online)?.id ?? this.cars.keys().next().value ?? "";
    this.resolve(now);
  }
  private resolve(now: number) {
    if (this.phase !== "derby") return false;
    const alive = this.alive();
    if (this.mode === "flag" || this.mode === "juggernaut") {
      if (now < this.ends && this.cars.size > 1) return false;
      if (this.mode === "flag") this.scoreFlag(now);
      return this.end(this.topScore());
    }
    if (this.mode === "infection") {
      const survivors = [...this.cars.values()].filter((p) => p.alive && p.role !== "infected");
      if (survivors.length === 1) this.objective.lastSurvivor = survivors[0].nickname;
      if (survivors.length && now < this.ends && this.cars.size > 1) return false;
      this.end(undefined);
      this.winner = survivors.length ? "Survivors" : "Infected";
      for (const p of this.cars.values()) {
        if (survivors.length ? survivors.includes(p) : p.role === "infected") {
          p.wins++;
          p.score++;
        }
      }
      return true;
    }
    if (this.mode === "sumo" || this.mode === "bomb")
      return alive.length <= 1 ? this.end(alive[0], 1) : false;
    if (alive.length > 1 && now < this.ends) return false;
    const hp = (p: Entry) => p.damage.integrity;
    return this.end(alive.sort((a, b) => hp(b) - hp(a) || a.slot - b.slot)[0], rules.derby.winPoints);
  }

  private objectiveTick(now: number) {
    let changed = false;
    if (this.mode === "flag") {
      const holder = this.cars.get(this.objective.holder);
      if (holder && !holder.online) this.dropFlag(holder.frame?.p, now);
      if (!this.objective.holder && now >= this.objective.availableAt) {
        const [x, , z] = this.objective.flagAt;
        const pickup = this.alive().find(
          (p) =>
            p.online &&
            p.frame &&
            Math.hypot(p.frame.p[0] - x, p.frame.p[2] - z) <= rules.flag.pickupRadius,
        );
        if (pickup) {
          this.objective.holder = pickup.id;
          this.scoredAt = now;
          this.protectionUntil = now + rules.flag.immunityMs;
        }
      }
      this.scoreFlag(now);
      changed = true;
    }
    if (this.mode === "bomb" && this.objective.holder) {
      const holder = this.cars.get(this.objective.holder);
      if (holder && now >= this.bombDue) return this.wreck(holder.id, holder.life, now);
      if (!this.objective.bombWarning && now >= this.bombDue - rules.bomb.warningMs) {
        this.objective.bombWarning = now;
        changed = true;
      }
    }
    if (this.mode === "sumo") {
      const radius =
        rules.sumo.radius -
        Math.min(rules.sumo.rings, Math.floor((now - this.started) / rules.sumo.ringMs)) *
          rules.sumo.ringWidth;
      if (this.objective.plateRadius !== radius) {
        this.objective.plateRadius = radius;
        changed = true;
      }
      for (const p of this.alive()) {
        if (p.frame && p.frame.p[1] < rules.sumo.fallHeight)
          changed = this.wreck(p.id, p.life, now) || changed;
      }
    }
    return this.resolve(now) || changed;
  }

  tick(now: number) {
    let dirty = false;
    if (this.phase === "free" || this.phase === "derby") {
      for (const p of this.cars.values())
        if (p.online && p.respawn && p.respawn <= now) {
          this.fresh(p);
          dirty = true;
        }
    }
    if (this.phase === "derby") {
      if (this.mode !== "derby") return this.objectiveTick(now) || dirty;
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
