import * as T from "three";
import R from "@dimforge/rapier3d-compat";
import { Damage } from "@smashhole/damage";
import { rules, spawnPose, type Vehicle, type Frame, type Driver, type Strike } from "@smashhole/shared";
import { sedan } from "./sedan";
import { crashEffects } from "./crash-effects";
import type { Drive } from "./drive";

export function paint(model: ReturnType<typeof sedan>, color: string) {
  for (const mesh of model.parts.values())
    if (mesh.userData.paint ?? (mesh.name.startsWith("body_") || mesh.name.startsWith("door_") || mesh.name === "trunk"))
      (mesh.material as T.MeshStandardMaterial).color.set(color);
}
export function disposeModel(model: ReturnType<typeof sedan>) {
  const meshes = new Set<T.Mesh>();
  for (const root of [model.body, ...model.parts.values()])
    root.traverse((o) => {
      if (o instanceof T.Mesh || o instanceof T.LineSegments) meshes.add(o as T.Mesh);
    });
  for (const m of meshes) {
    m.geometry.dispose();
    for (const mat of ([] as T.Material[]).concat(m.material)) mat.dispose();
  }
  model.body.removeFromParent();
}
export class Peer {
  readonly model: ReturnType<typeof sedan>;
  readonly damage: Damage;
  readonly body: R.RigidBody;
  private fx;
  private frames: { received: number; f: Frame }[] = [];
  index = 0;
  speed = 0;
  constructor(
    readonly driver: Driver,
    private scene: T.Scene,
    private drive: Drive,
    private vehicle: Vehicle,
  ) {
    const pose = spawnPose(driver.slot);
    this.model = sedan(vehicle);
    this.damage = new Damage(vehicle.damage);
    this.body = drive.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(...pose.p)
        .setRotation(new T.Quaternion(...pose.q)),
    );
    if (vehicle.prepared) {
      for (const { size, center } of vehicle.colliders) {
        drive.world.createCollider(R.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2)
          .setTranslation(...center).setCollisionGroups(0x00040004), this.body);
      }
    } else {
      drive.world.createCollider(R.ColliderDesc.cuboid(0.9, 0.42, 2.1).setCollisionGroups(0x00040004), this.body);
    }
    this.body.userData = { driver: driver.id };
    this.model.body.name = driver.id;
    paint(this.model, driver.paint);
    scene.add(this.model.body);
    this.model.body.position.set(...pose.p);
    this.model.body.quaternion.set(...pose.q);
    this.fx = crashEffects(
      scene,
      { world: drive.world, body: this.body, damage: this.damage },
      this.model,
      () => {},
    );
  }
  push(f: Frame, now: number) {
    if (this.frames.length && this.frames[this.frames.length - 1].f.seq >= f.seq) return;
    this.speed = Math.hypot(...f.v);
    this.frames.push({ received: now, f });
    if (this.frames.length > 16) this.frames.shift();
  }
  apply(s: Strike) {
    if (s.index <= this.index) return;
    this.index = s.index;
    this.fx.impact(s.hit, this.damage.apply(s.hit));
  }
  wreck() {
    if (!this.damage.wrecked) {
      this.damage.wrecked = true;
      this.fx.wreck();
    }
    this.body.setEnabled(false);
  }
  sample(now: number) {
    const target = now - rules.network.interpolateMs;
    while (this.frames.length > 2 && this.frames[1].received <= target) this.frames.shift();
    const a = this.frames[0],
      b = this.frames[1];
    if (!a) return;
    const m = this.model.body;
    if (b && target <= b.received) {
      const t = T.MathUtils.clamp((target - a.received) / Math.max(1, b.received - a.received), 0, 1);
      m.position.set(...a.f.p).lerp(new T.Vector3(...b.f.p), t);
      m.quaternion.set(...a.f.q).slerp(new T.Quaternion(...b.f.q), t);
    } else {
      const last = b ?? a;
      const dt = T.MathUtils.clamp(target - last.received, 0, rules.network.extrapolateMs) / 1000;
      m.position.set(...last.f.p).addScaledVector(new T.Vector3(...last.f.v), dt);
      m.quaternion.set(...last.f.q);
    }
    this.body.setNextKinematicTranslation(m.position);
    this.body.setNextKinematicRotation(m.quaternion);
    this.model.wheels.forEach((w, i) => {
      if (w.parent !== m) return;
      w.position.y = this.vehicle.prepared ? this.vehicle.wheels[i][1] : this.vehicle.tuning.anchorHeight - this.vehicle.tuning.springLength;
      w.rotation.order = "YXZ";
      w.rotation.y = i < 2 ? a.f.steer : 0;
      w.rotation.x = a.f.spin;
    });
  }
  get voicePosition() {
    return this.fx.driverPosition;
  }
  update(dt: number) {
    this.fx.update(dt);
  }
  dispose() {
    this.fx.dispose();
    disposeModel(this.model);
    this.drive.world.removeRigidBody(this.body);
  }
}
