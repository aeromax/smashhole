import R from "@dimforge/rapier3d-compat";
import { damageConfig as cfg, damageCar } from "@smashhole/shared";
import { makeImpact, type Impact, type Vec } from "@smashhole/damage";
import { Quaternion, Vector3 } from "three";

export class Contacts {
  readonly queue = new R.EventQueue(true);
  attacker = "";
  otherVelocity?: { x: number; y: number; z: number };
  private cooldown = 0;
  private scrapeCooldown = 0;
  private serial = 0;
  read(world: R.World, body: R.RigidBody, speed: number, model = damageCar): { hit: Impact | null; scrape: Vec | null } {
    const dt = world.timestep;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.scrapeCooldown = Math.max(0, this.scrapeCooldown - dt);
    this.attacker = "";
    this.otherVelocity = undefined;
    let strongest = 0;
    let sum = 0,
      weight = 0;
    const point = new Vector3(),
      normal = new Vector3();
    this.queue.drainContactForceEvents((event) => {
      const a = world.getCollider(event.collider1()),
        b = world.getCollider(event.collider2());
      if (!a || !b || (a.parent()?.handle !== body.handle && b.parent()?.handle !== body.handle)) return;
      const impulse = event.totalForceMagnitude() * dt;
      const other = a.parent()?.handle === body.handle ? b.parent() : a.parent();
      const owner = other?.userData as { driver?: string } | undefined;
      if (owner?.driver && impulse > strongest) {
        strongest = impulse;
        this.attacker = owner.driver;
        this.otherVelocity = other?.linvel();
      }
      if (impulse < cfg.scrapeImpulse) return;
      world.contactPair(a, b, (m) => {
        const n = m.numSolverContacts();
        if (!n) return;
        const center = new Vector3();
        for (let i = 0; i < n; i++) {
          const pt = m.solverContactPoint(i);
          if (pt) center.add(pt);
        }
        center.divideScalar(n);
        const dir = new Vector3().copy(m.normal());
        if (dir.dot(new Vector3().copy(body.translation()).sub(center)) < 0) dir.negate();
        point.addScaledVector(center, impulse);
        normal.addScaledVector(dir, impulse);
        weight += impulse;
      });
      sum += impulse;
    });
    if (!weight) return { hit: null, scrape: null };
    const rotation = new Quaternion().copy(body.rotation()).invert();
    const local = point
      .divideScalar(weight)
      .sub(body.translation())
      .applyQuaternion(rotation)
      .toArray() as Vec;
    const direction = normal.normalize().applyQuaternion(rotation).toArray() as Vec;
    if (!this.cooldown && sum > cfg.minImpulse) {
      this.cooldown = cfg.contactInterval;
      return { hit: makeImpact(local, direction, sum, ++this.serial, model), scrape: null };
    }
    if (!this.scrapeCooldown && sum <= cfg.minImpulse && speed > cfg.scrapeSpeed) {
      this.scrapeCooldown = cfg.scrapeInterval;
      return { hit: null, scrape: local };
    }
    return { hit: null, scrape: null };
  }
}
