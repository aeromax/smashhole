import { beforeAll, afterEach, expect, test } from "vitest";
import RAPIER from "@dimforge/rapier3d-compat";
import { physics as p, rules } from "@smashhole/shared";
import { Drive, neutral, type Input } from "./drive";

beforeAll(async () => {
  await RAPIER.init();
});
let sim: Drive;
afterEach(() => sim.world.free());
function run(seconds: number, controls: Partial<Input> = {}) {
  for (let i = 0; i < Math.ceil(seconds * p.hz); i++) sim.step({ ...neutral, ...controls });
}
function spawn() {
  sim = new Drive();
  run(1);
}

test("full throttle clears the jump and lands inside the bowl", () => {
  spawn();
  let air = false,
    landed = false;
  for (let i = 0; i < p.hz * 8; i++) {
    sim.step({ ...neutral, gas: 1 });
    const { y, z } = sim.body.translation();
    expect(Number.isFinite(y) && y < 10 && y > 0).toBe(true);
    if (z > p.ramp.startZ + p.ramp.run && y > p.ramp.rise && sim.grounded === 0) air = true;
    if (air && sim.grounded >= 2 && y < 1.5) {
      landed = true;
      break;
    }
  }
  expect(air).toBe(true);
  expect(landed).toBe(true);
});
test("a left input turns left, then braking brings the car into reverse", () => {
  spawn();
  run(1.4, { gas: 1, steer: 1 });
  expect(sim.body.translation().x).toBeGreaterThan(0.3);
  run(3, { brake: 1 });
  expect(sim.speed).toBeLessThan(-1);
});
test("holding reset rights an overturned car in place", () => {
  spawn();
  sim.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
  run(1);
  const start = sim.body.translation();
  run(p.resetHold + 0.5, { reset: true });
  expect(Math.abs(sim.body.rotation().w)).toBeGreaterThan(0.9);
  expect(
    Math.hypot(sim.body.translation().x - start.x, sim.body.translation().z - start.z),
  ).toBeLessThan(1);
});

test("a 50 km/h head-on wall strike damages the nose and repeated collisions detach parts", () => {
  spawn();
  const strike = () => {
    sim.body.setTranslation({ x: 0, y: 0.65, z: 32 }, true);
    sim.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    sim.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    sim.body.setLinvel({ x: 0, y: 0, z: 50 / 3.6 }, true);
    run(0.65);
  };
  strike();
  expect(sim.damage.health.get("body_front")).toBeLessThan(100);
  expect(sim.damage.health.get("hood")).toBeGreaterThan(0);
  for (let i = 0; i < 6; i++) strike();
  expect(sim.damage.health.get("hood")).toBe(0);
  expect(
    Math.min(sim.damage.health.get("wheel_front_left")!, sim.damage.health.get("wheel_front_right")!),
  ).toBe(0);
  expect(sim.damage.engine).toBe(0);
  run(3);
  expect(sim.damage.wrecked).toBe(true);
});

test("collision events change visible vertices, release debris and eject a jointed driver", async () => {
  const { Scene } = await import("three"),
    { sedan } = await import("./sedan"),
    { crashEffects } = await import("./crash-effects");
  spawn();
  const scene = new Scene(),
    model = sedan();
  scene.add(model.body);
  const hood = model.parts.get("hood")!;
  const before = hood.geometry.attributes.position.array.slice();
  const sounds: string[] = [];
  const fx = crashEffects(scene, sim, model, (_strength, kind) => sounds.push(kind));
  sim.onImpact = fx.impact;
  sim.onWreck = fx.wreck;
  for (let i = 0; i < 7; i++) {
    sim.body.setTranslation({ x: 0, y: 0.65, z: 32 }, true);
    sim.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    sim.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    sim.body.setLinvel({ x: 0, y: 0, z: 50 / 3.6 }, true);
    run(0.65);
    if (i === 0) {
      expect(hood.parent).toBe(model.body);
      expect(hood.geometry.attributes.position.array).not.toEqual(before);
    }
  }
  run(3);
  expect(hood.parent).toBe(scene);
  expect(sim.world.impulseJoints.len()).toBe(5);
  expect(sounds.filter((kind) => kind === "boom")).toHaveLength(1);
  fx.update(21);
  expect(hood.parent).toBeNull();
});

test("a crumbled Plate ring removes its collision surface", () => {
  spawn();
  const { radius, ringWidth, fallHeight } = rules.sumo;
  sim.usePlate(radius);
  sim.revive([radius - ringWidth / 2, 1, 0], [0, 0, 0, 1]);
  run(0.5);
  expect(sim.body.translation().y).toBeGreaterThan(0);
  sim.usePlate(radius - ringWidth);
  run(1.5);
  expect(sim.body.translation().y).toBeLessThan(fallHeight);
});

test("a prepared truck drives and takes damage using its own parts after a chassis swap", async () => {
  const { readFileSync } = await import("node:fs");
  const { garageCar, vehicleFor } = await import("@smashhole/shared");
  const source = readFileSync(new URL("../../../content/cars/municipal-menace/car.json", import.meta.url), "utf8");
  const truck = garageCar.parse(JSON.parse(source));
  const vehicle = vehicleFor(truck);
  spawn();
  sim.useVehicle(vehicle);
  sim.revive(p.spawn, [0, 0, 0, 1]);
  run(1);
  expect(sim.grounded).toBe(4);
  expect(sim.body.numColliders()).toBe(3);
  run(2, { gas: 1 });
  expect(sim.speed * 3.6).toBeGreaterThan(20);
  sim.body.setTranslation({ x: 0, y: 0.85, z: 30 }, true);
  sim.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
  sim.body.setLinvel({ x: 0, y: 0, z: 50 / 3.6 }, true);
  run(0.75);
  expect(sim.damage.integrity).toBeLessThan(1);
  expect(sim.damage.model.parts.some((part) => part.id.startsWith("compactor-hopper"))).toBe(true);
  sim.useVehicle(vehicleFor());
  sim.revive(p.spawn, [0, 0, 0, 1]);
  expect(sim.body.numColliders()).toBe(4);
  expect(sim.damage.integrity).toBe(1);
});
