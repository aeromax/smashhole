import { beforeAll, afterEach, expect, test } from "vitest";
import RAPIER from "@dimforge/rapier3d-compat";
import { physics as p } from "@smashhole/shared";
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
