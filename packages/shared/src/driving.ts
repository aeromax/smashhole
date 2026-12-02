import { z } from "zod";
import carData from "../../../content/cars/pit-sedan/car.json" with { type: "json" };
import physicsData from "../../../content/config/physics.json" with { type: "json" };

const pos = z.number().positive();
const vec = z.tuple([z.number(), z.number(), z.number()]);
export const car = z
  .object({
    mass: pos,
    centerOfMass: vec,
    inertia: z.tuple([pos, pos, pos]),
    wheelRadius: pos,
    halfTrack: pos,
    wheelbase: pos,
    anchorHeight: z.number(),
    springLength: pos,
    springStiffness: pos,
    compression: pos,
    relaxation: pos,
    grip: pos,
    handbrakeGrip: pos,
    drivetrain: z.enum(["FWD", "RWD", "AWD"]),
    gearRatios: z.array(pos).length(5),
    finalDrive: pos,
    torqueCurve: z
      .array(z.tuple([pos, pos]))
      .min(2)
      .refine((points) => points.every(([rpm], i) => !i || rpm > points[i - 1][0])),
    shiftUp: pos,
    shiftDown: pos,
    topSpeedKph: pos,
    reverseSpeedKph: pos,
  })
  .parse(carData);
export const physics = z
  .object({
    hz: pos.int(),
    gravity: pos,
    maxCatchupSteps: pos.int(),
    drag: pos,
    angularDamping: pos,
    steerAngle: pos,
    steerFalloff: pos,
    steerResponse: pos,
    brakeImpulse: pos,
    handbrakeImpulse: pos,
    directionThreshold: pos,
    antiRoll: pos,
    airTorque: pos,
    resetHold: pos,
    resetCooldown: pos,
    resetSpeed: pos,
    spawn: vec,
    ramp: z.object({ width: pos, run: pos, rise: pos, startZ: z.number() }),
    camera: z.object({
      height: pos,
      distance: pos,
      lookAhead: pos,
      response: pos,
      fov: pos,
      fastFov: pos,
    }),
    padDeadzone: z.number().min(0).lt(1),
  })
  .parse(physicsData);
