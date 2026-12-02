import { damageCar, damageConfig as cfg } from "@smashhole/shared";

export type Vec = [number, number, number];
export type Part = (typeof damageCar.parts)[number];
export interface Impact {
  partId: string;
  localPoint: Vec;
  localDir: Vec;
  magnitude: number;
  seed: number;
  impulse: number;
}
function distance(part: Part, point: Vec) {
  return Math.hypot(
    ...point.map((v, i) => Math.max(0, Math.abs(v - part.center[i]) - part.size[i] / 2)),
  );
}
export function makeImpact(point: Vec, direction: Vec, impulse: number, seed: number, model = damageCar): Impact | null {
  if (impulse <= cfg.minImpulse) return null;
  const closest = model.parts.reduce((a, b) => (distance(a, point) <= distance(b, point) ? a : b));
  return {
    partId: closest.id,
    localPoint: point,
    localDir: direction,
    impulse,
    seed,
    magnitude: Math.min(cfg.maxHit, (impulse - cfg.minImpulse) * cfg.impulseScale * model.toughness),
  };
}

export class Damage {
  health: Map<string, number>;
  private readonly initial: number;
  constructor(readonly model = damageCar) {
    this.health = new Map(model.parts.map((p) => [p.id, cfg.health[p.kind]]));
    this.initial = [...this.health.values()].reduce((a, b) => a + b, cfg.health.engine);
  }
  engine = cfg.health.engine;
  fuse: number | null = null;
  wrecked = false;
  get integrity() {
    return [...this.health.values()].reduce((a, b) => a + b, this.engine) / this.initial;
  }
  get power() {
    return this.wrecked ? 0 : Math.min(1, this.engine / (cfg.health.engine * cfg.powerThreshold));
  }
  apply(hit: Impact) {
    const changes: { part: Part; amount: number; broken: boolean }[] = [];
    if (this.wrecked) return changes;
    for (const part of this.model.parts) {
      const hp = this.health.get(part.id) ?? 0;
      const falloff = 1 - distance(part, hit.localPoint) / cfg.transferRadius;
      if (hp <= 0 || falloff <= 0) continue;
      const amount =
        hit.magnitude * (part.id === hit.partId ? 1 : cfg.minTransfer + (1 - cfg.minTransfer) * falloff);
      this.health.set(part.id, Math.max(0, hp - amount));
      changes.push({ part, amount, broken: hp <= amount });
    }
    const nose = this.model.parts.find((p) => p.id === "body_front") ??
      this.model.parts.filter((p) => p.kind === "body").reduce((a, b) => a.center[2] >= b.center[2] ? a : b);
    if (nose)
      this.engine = Math.max(
        0,
        this.engine -
          hit.magnitude *
            cfg.engineTransfer *
            Math.max(0, 1 - distance(nose, hit.localPoint) / cfg.transferRadius),
      );
    const body = this.model.parts.filter((p) => p.kind === "body");
    const bodyFraction =
      body.reduce((sum, p) => sum + (this.health.get(p.id) ?? 0), 0) / (body.length * cfg.health.body);
    if (bodyFraction < cfg.wreckBodyFraction) this.fuse = 0;
    else if (this.engine === 0 && this.fuse === null) this.fuse = cfg.fuseSeconds;
    return changes;
  }
  tick(dt: number) {
    if (this.fuse === null || this.wrecked) return false;
    this.fuse = Math.max(0, this.fuse - dt);
    if (this.fuse > 1e-8) return false;
    this.wrecked = true;
    return true;
  }
}

// Arrays are in chassis coordinates. Rest positions bound accumulated crush across impacts.
export function deform(vertices: Float32Array, rest: Float32Array, part: Part, hit: Impact) {
  const radius = cfg.baseRadius * Math.sqrt(hit.magnitude);
  for (let i = 0; i < vertices.length; i += 3) {
    const x = rest[i],
      y = rest[i + 1],
      z = rest[i + 2];
    const d = Math.hypot(x - hit.localPoint[0], y - hit.localPoint[1], z - hit.localPoint[2]);
    if (d >= radius) continue;
    // Hash position so coincident vertices on split faces stay welded.
    let hash =
      hit.seed ^
      Math.imul(Math.round(x * 1000), 73856093) ^
      Math.imul(Math.round(y * 1000), 19349663) ^
      Math.imul(Math.round(z * 1000), 83492791);
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    const noise = (hash >>> 0) / 0xffffffff;
    const t = 1 - d / radius;
    const depth = cfg.depthPerPoint * hit.magnitude * t * t * (3 - 2 * t);
    const dx = vertices[i] - x + hit.localDir[0] * depth,
      dy = vertices[i + 1] - y + (hit.localDir[1] + 0.55 * noise) * depth,
      dz = vertices[i + 2] - z + hit.localDir[2] * depth;
    const scale = Math.min(1, part.maxCrush / (Math.hypot(dx, dy, dz) || 1));
    vertices[i] = x + scale * dx;
    vertices[i + 1] = y + scale * dy;
    vertices[i + 2] = z + scale * dz;
  }
}
