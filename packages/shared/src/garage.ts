import { z } from "zod";
import { car } from "./driving.ts";
import { damageCar } from "./damage-config.ts";

export const maxCarTriangles = 60_000;
export const maxCarBytes = 10 * 1024 * 1024;
export const wheelIds = ["wheel_front_left", "wheel_front_right", "wheel_rear_left", "wheel_rear_right"] as const;
export const carId = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(48);
const coordinate = z.number().min(-30).max(30);
const vector = z.tuple([coordinate, coordinate, coordinate]);
const size = z.tuple([z.number().positive().max(30), z.number().positive().max(30), z.number().positive().max(30)]);
const shape = z.object({ center: vector, size });
export const partKinds = ["body", "panel", "glass", "light", "wheel"] as const;
const part = shape.extend({
  id: carId.or(z.enum(wheelIds)),
  kind: z.enum(partKinds),
  color: z.number().int().min(0).max(0xffffff),
  paint: z.boolean(),
  maxCrush: z.number().positive().max(2),
  vertices: z.array(coordinate).min(9).max(maxCarTriangles * 9).refine((v) => v.length % 9 === 0),
});
export const garageCar = z.object({
  id: carId,
  name: z.string().trim().min(1).max(64),
  mass: z.number().min(300).max(15_000),
  centerOfMass: vector,
  drivetrain: z.enum(["FWD", "RWD", "AWD"]),
  power: z.number().min(0.4).max(4),
  topSpeedKph: z.number().min(50).max(300),
  toughness: z.number().min(0.15).max(2),
  wheelRadius: z.number().min(0.12).max(1.2),
  wheels: z.tuple([vector, vector, vector, vector]),
  colliders: z.array(shape).min(3).max(6),
  parts: z.array(part).min(5).max(128),
}).superRefine(({ parts, wheels, wheelRadius }, ctx) => {
  const ids = new Set(parts.map((item) => item.id));
  const validWheels = parts.filter((item) => item.kind === "wheel");
  if (ids.size !== parts.length || !parts.some((item) => item.kind === "body") ||
      validWheels.length !== wheelIds.length || !wheelIds.every((id) => validWheels.some((item) => item.id === id))) {
    ctx.addIssue({ code: "custom", path: ["parts"], message: "Assign unique part IDs, four named wheels and at least one body part." });
  }
  if (parts.reduce((sum, item) => sum + item.vertices.length / 9, 0) > maxCarTriangles) {
    ctx.addIssue({ code: "custom", path: ["parts"], message: `Keep the car under ${maxCarTriangles.toLocaleString()} triangles.` });
  }
  const [fl, fr, rl, rr] = wheels;
  if (fl[0] - fr[0] < wheelRadius || rl[0] - rr[0] < wheelRadius ||
      fl[2] - rl[2] < wheelRadius || fr[2] - rr[2] < wheelRadius) {
    ctx.addIssue({ code: "custom", path: ["wheels"], message: "Position left wheels on +X and front wheels on +Z, with enough separation to drive." });
  }
});
export type GarageCar = z.infer<typeof garageCar>;
export type Vehicle = ReturnType<typeof vehicleFor>;
const sedanColliders: GarageCar["colliders"] = [
  { center: [0, 0, 0], size: [1.78, 0.44, 2.3] },
  { center: [0, 0, 1.64], size: [1.64, 0.38, 1.02] },
  { center: [0, 0, -1.64], size: [1.64, 0.38, 1.02] },
  { center: [0, 0.48, -0.26], size: [1.5, 0.58, 1.68] },
];
export function vehicleFor(prepared?: GarageCar) {
  const wheels = prepared?.wheels ?? [1, -1].flatMap((end) => [1, -1].map((side): GarageCar["wheels"][number] =>
    [side * car.halfTrack, car.anchorHeight, end * car.wheelbase / 2]));
  const colliders = prepared?.colliders ?? sedanColliders;
  const tuning = prepared ? {
    ...car,
    mass: prepared.mass,
    inertia: car.inertia.map((value) => value * prepared.mass / car.mass) as typeof car.inertia,
    centerOfMass: prepared.centerOfMass,
    drivetrain: prepared.drivetrain,
    topSpeedKph: prepared.topSpeedKph,
    wheelRadius: prepared.wheelRadius,
    torqueCurve: car.torqueCurve.map(([rpm, torque]): [number, number] => [rpm, torque * prepared.power]),
  } : car;
  const damage = prepared ? { parts: prepared.parts, toughness: prepared.toughness } : damageCar;
  return { prepared, wheels, colliders, tuning, damage };
}
