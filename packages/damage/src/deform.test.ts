import { expect, test } from "vitest";
import { damageCar, damageConfig } from "@smashhole/shared";
import { Damage, deform, makeImpact } from "./index";
test("replaying a hit gives byte-identical dents and respects cumulative crush", () => {
  const part = damageCar.parts[0],
    hit = makeImpact([0, 0, 2], [0, 0, -1], 16000, 19)!;
  const rest = new Float32Array([0, 0.02, 2, 0.2, 0.02, 2, 0.4, 0.12, 2, 0, 0, -2]);
  const a = rest.slice(),
    b = rest.slice();
  for (let i = 0; i < 8; i++) {
    deform(a, rest, part, hit);
    deform(b, rest, part, hit);
  }
  expect(new Uint8Array(a.buffer)).toEqual(new Uint8Array(b.buffer));
  expect(a[2]).toBeLessThan(rest[2]);
  expect(Math.hypot(a[0], a[1] - rest[1], a[2] - rest[2])).toBeLessThanOrEqual(part.maxCrush + 0.00001);
  expect(a.slice(9)).toEqual(rest.slice(9));
});
test("a dead engine loses power, then explodes just once after its fuse", () => {
  const car = new Damage(),
    hit = makeImpact([0.7, 0, 2.05], [0, 0, -1], 18000, 5)!;
  while (car.engine > 0) car.apply(hit);
  expect(car.power).toBe(0);
  expect(car.health.get("hood")).toBe(0);
  expect(car.health.get("wheel_front_left")).toBe(0);
  expect(car.tick(damageConfig.fuseSeconds - 0.001)).toBe(false);
  expect(car.tick(0.001)).toBe(true);
  expect(car.tick(1)).toBe(false);
});
