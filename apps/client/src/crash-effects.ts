import * as T from "three";
import R from "@dimforge/rapier3d-compat";
import { damageConfig as cfg } from "@smashhole/shared";
import type { Impact, Damage, Vec } from "@smashhole/damage";
import type { Drive } from "./drive";
import type { sedan } from "./sedan";

type Particle = {
  pos: T.Vector3;
  vel: T.Vector3;
  life: number;
  max: number;
  size: number;
  color: T.Color;
  lift: number;
};
export function crashEffects(
  scene: T.Scene,
  drive: Pick<Drive, "damage" | "world" | "body">,
  model: ReturnType<typeof sedan>,
  sound: (strength: number, kind: "impact" | "boom" | "beep" | "scrape") => void,
) {
  const debris: { body: R.RigidBody; mesh: T.Object3D; life: number }[] = [];
  const particles: Particle[] = [];
  const batch = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 0),
    new T.MeshBasicMaterial(),
    cfg.particleLimit,
  );
  batch.count = 0;
  batch.frustumCulled = false;
  scene.add(batch);
  const light = new T.PointLight(0xff7728, 0, 18);
  scene.add(light);
  const ring = new T.Mesh(
    new T.RingGeometry(0.87, 1, 48),
    new T.MeshBasicMaterial({
      color: 0xffd78b,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: T.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.visible = false;
  scene.add(ring);
  const matrix = new T.Object3D();
  let dummyTorso: R.RigidBody | undefined;
  let shake = 0,
    beep = 0,
    ejected = false;
  function pose() {
    model.body.position.copy(drive.body.translation());
    model.body.quaternion.copy(drive.body.rotation());
    model.body.updateMatrixWorld(true);
  }
  function worldPoint(local: Vec) {
    return new T.Vector3(...local).applyQuaternion(model.body.quaternion).add(model.body.position);
  }
  function spray(
    origin: T.Vector3,
    count: number,
    color: number,
    size: number,
    speed: number,
    lift: number,
    life: number,
  ) {
    for (let i = 0; i < count && particles.length < cfg.particleLimit; i++) {
      const velocity = new T.Vector3(
        Math.random() - 0.5,
        Math.random() * 0.85 + 0.15,
        Math.random() - 0.5,
      ).multiplyScalar(speed);
      particles.push({
        pos: origin.clone(),
        vel: velocity,
        life,
        max: life,
        size: size * (0.6 + Math.random() * 0.8),
        color: new T.Color(color),
        lift,
      });
    }
  }
  function moving(mesh: T.Object3D, collider: R.ColliderDesc, kick: T.Vector3) {
    const location = mesh.getWorldPosition(new T.Vector3()),
      rotation = mesh.getWorldQuaternion(new T.Quaternion());
    scene.attach(mesh);
    const velocity = new T.Vector3().copy(drive.body.linvel()).add(kick);
    const body = drive.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(location.x, location.y, location.z)
        .setRotation(rotation)
        .setLinvel(velocity.x, velocity.y, velocity.z)
        .setAngvel({ x: 2, y: 1, z: -2 }),
    );
    // Cosmetic bodies collide with the arena and each other, but never the vehicle.
    drive.world.createCollider(collider.setCollisionGroups(0x00020003).setDensity(20), body);
    debris.push({ body, mesh, life: cfg.debrisSeconds });
    return body;
  }
  function eject() {
    if (ejected) return;
    ejected = true;
    const material = new T.MeshStandardMaterial({ color: 0xe9a833, roughness: 0.7 });
    const segments = [
      [0, 0, 0, 0.17, 0.25, 0.1],
      [0, 0.39, 0, 0.13, 0.14, 0.13],
      [-0.26, 0.02, 0, 0.07, 0.22, 0.07],
      [0.26, 0.02, 0, 0.07, 0.22, 0.07],
      [-0.1, -0.44, 0, 0.08, 0.23, 0.08],
      [0.1, -0.44, 0, 0.08, 0.23, 0.08],
    ];
    const bodies = segments.map(([x, y, z, w, h, d], i) => {
      const mesh = new T.Mesh(
        i === 1 ? new T.SphereGeometry(w, 10, 8) : new T.BoxGeometry(2 * w, 2 * h, 2 * d),
        material,
      );
      mesh.position.copy(worldPoint([x, y + 1.3, z + 0.55]));
      mesh.quaternion.copy(model.body.quaternion);
      scene.add(mesh);
      return moving(
        mesh,
        R.ColliderDesc.cuboid(w, h, d),
        new T.Vector3(0, 6, 3).applyQuaternion(model.body.quaternion),
      );
    });
    dummyTorso = bodies[0];
    for (let i = 1; i < bodies.length; i++) {
      const [x, y] = segments[i],
        anchorY = i === 1 ? 0.25 : i < 4 ? 0.17 : -0.23;
      const joint = drive.world.createImpulseJoint(
        R.JointData.spherical({ x, y: anchorY, z: 0 }, { x: 0, y: anchorY - y, z: 0 }),
        bodies[0],
        bodies[i],
        true,
      );
      joint.setContactsEnabled(false);
    }
  }
  function impact(hit: Impact, changes: ReturnType<Damage["apply"]>) {
    pose();
    const point = worldPoint(hit.localPoint);
    spray(point, Math.ceil(hit.magnitude / 3), 0xffb541, 0.035, 6, -9, 0.42);
    sound(Math.min(1, hit.magnitude / cfg.maxHit), "impact");
    for (const { part, amount, broken } of changes) {
      const mesh = model.parts.get(part.id);
      if (!mesh || mesh.parent !== model.body || !mesh.visible) continue;
      model.dent(part, { ...hit, magnitude: amount });
      if (
        !broken &&
        part.kind === "glass" &&
        (drive.damage.health.get(part.id) ?? 0) < cfg.health.glass / 2
      ) {
        if (!mesh.getObjectByName("fractures")) {
          const lines: number[] = [];
          for (let i = 0; i < 9; i++) {
            const angle = (i * 2 * Math.PI) / 9;
            const z = (part.size[2] / 2) * Math.sign(part.center[2]) * 1.04;
            const x = Math.cos(angle) * part.size[0] * 0.44,
              y = Math.sin(angle) * part.size[1] * 0.45;
            lines.push(0, 0, z, x * 0.49 + 0.028, y * 0.45, z, x * 0.49 + 0.028, y * 0.45, z, x, y, z);
          }
          const geometry = new T.BufferGeometry().setAttribute(
            "position",
            new T.Float32BufferAttribute(lines, 3),
          );
          const cracks = new T.LineSegments(geometry, new T.LineBasicMaterial({ color: 0xe5f7ef }));
          cracks.name = "fractures";
          mesh.add(cracks);
        }
      }
      if (!broken || part.kind === "body") continue;
      if (part.kind === "glass" || part.kind === "light") {
        spray(mesh.getWorldPosition(new T.Vector3()), 16, 0xb9f0f4, 0.055, 5, -9, 0.7);
        mesh.visible = false;
      } else {
        const [x, y, z] = part.size;
        const collider =
          part.kind === "wheel"
            ? R.ColliderDesc.cylinder(x / 2, y / 2).setRotation({
                x: 0,
                y: 0,
                z: Math.SQRT1_2,
                w: Math.SQRT1_2,
              })
            : R.ColliderDesc.cuboid(x / 2, y / 2, z / 2);
        moving(
          mesh,
          collider,
          new T.Vector3(...part.center)
            .normalize()
            .multiplyScalar(2)
            .add(new T.Vector3(0, 2, 0)),
        );
      }
    }
    if (hit.impulse >= cfg.ejectImpulse) eject();
  }
  function wreck() {
    pose();
    eject();
    const pos = model.body.position;
    spray(pos, 70, 0xff7029, 0.48, 10, -3, 0.95);
    spray(pos, 45, 0x332e2c, 0.5, 7, 1, 2.4);
    ring.position.set(pos.x, Math.max(0.04, pos.y - 0.5), pos.z);
    sound(1, "boom");
    shake = cfg.shakeSeconds;
  }
  function update(dt: number) {
    const hp = drive.damage.engine / cfg.health.engine;
    const origin = worldPoint([0, 0.45, 1.42]);
    light.position.copy(origin);
    light.intensity = hp <= cfg.fireThreshold ? 8 + Math.random() * 5 : 0;
    if (shake > 0) light.intensity += (100 * shake) / cfg.shakeSeconds;
    if (drive.damage.fuse !== null && !drive.damage.wrecked) {
      beep -= dt;
      if (beep <= 0) {
        sound(0.4, "beep");
        beep = 0.15 + 0.12 * drive.damage.fuse;
      }
    }
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.life -= dt;
      if (d.life <= 0) {
        if (d.body === dummyTorso) dummyTorso = undefined;
        scene.remove(d.mesh);
        drive.world.removeRigidBody(d.body);
        debris.splice(i, 1);
        continue;
      }
      d.mesh.position.copy(d.body.translation());
      d.mesh.quaternion.copy(d.body.rotation());
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.vel.y += p.lift * dt;
      p.pos.addScaledVector(p.vel, dt);
    }
    particles.forEach((p, i) => {
      matrix.position.copy(p.pos);
      matrix.scale.setScalar(p.size * Math.min(1, (p.life / p.max) * 3));
      matrix.updateMatrix();
      batch.setMatrixAt(i, matrix.matrix);
      batch.setColorAt(i, p.color);
    });
    batch.count = particles.length;
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    ring.visible = shake > 0;
    if (ring.visible) {
      ring.scale.setScalar(1 + 12 * (1 - shake / cfg.shakeSeconds));
      ring.material.opacity = (0.65 * shake) / cfg.shakeSeconds;
    }
    shake = Math.max(0, shake - dt);
    return shake / cfg.shakeSeconds;
  }
  return {
    get driverPosition() {
      return dummyTorso?.translation() ?? model.body.position;
    },
    impact,
    wreck,
    update,
    dispose() {
      for (const d of debris) {
        d.mesh.removeFromParent();
        drive.world.removeRigidBody(d.body);
      }
      debris.length = 0;
      batch.removeFromParent();
      batch.dispose();
      batch.geometry.dispose();
      batch.material.dispose();
      ring.removeFromParent();
      ring.geometry.dispose();
      ring.material.dispose();
      light.removeFromParent();
      light.dispose();
    },
    scrape(point: Vec) {
      pose();
      spray(worldPoint(point), 4, 0xffa82a, 0.03, 4, -5, 0.3);
      sound(0.12, "scrape");
    },
  };
}
