import * as T from "three";
import {
  BatchedRenderer,
  ConstantValue,
  IntervalValue,
  ParticleSystem,
  ConeEmitter,
} from "three.quarks";
import { damageConfig as cfg } from "@smashhole/shared";

export function enginePlume(scene: T.Scene) {
  const batch = new BatchedRenderer();
  scene.add(batch);
  const side = 32,
    pixels = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const i = (y * side + x) * 4,
        distance = Math.hypot((2 * x + 1) / side - 1, (2 * y + 1) / side - 1);
      pixels.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - distance) ** 2)], i);
    }
  const map = new T.DataTexture(pixels, side, side);
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  function emitter(color: number, fire: boolean) {
    const rate = new ConstantValue(0);
    const system = new ParticleSystem({
      looping: true,
      worldSpace: true,
      shape: new ConeEmitter({ radius: 0.15, angle: 0.24 }),
      emissionOverTime: rate,
      startLife: new IntervalValue(fire ? 0.28 : 1, fire ? 0.65 : 2),
      startSpeed: new IntervalValue(1, fire ? 3.2 : 2.1),
      startSize: new IntervalValue(fire ? 0.45 : 0.85, fire ? 0.85 : 1.65),
      material: new T.MeshBasicMaterial({
        map,
        color,
        transparent: true,
        depthWrite: false,
        blending: fire ? T.AdditiveBlending : T.NormalBlending,
      }),
    });
    system.emitter.rotation.x = -Math.PI / 2;
    scene.add(system.emitter);
    batch.addSystem(system);
    return { system, rate };
  }
  const gray = emitter(0x55514b, false),
    black = emitter(0x23211e, false),
    fire = emitter(0xff7b20, true);
  return (dt: number, position: T.Vector3, health: number) => {
    const smoky = health <= cfg.smokeThreshold;
    gray.rate.value = smoky && health > 0.25 ? 2 / cfg.smokeInterval : 0;
    black.rate.value = smoky && health <= 0.25 ? 2 / cfg.smokeInterval : 0;
    fire.rate.value = health <= cfg.fireThreshold ? 4 / cfg.smokeInterval : 0;
    for (const entry of [gray, black, fire]) {
      entry.system.emitter.position.copy(position);
      entry.system.emitter.updateMatrixWorld();
    }
    batch.update(dt);
  };
}
