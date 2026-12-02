import { z } from "zod";
import file from "../../../content/config/damage.json" with { type: "json" };
import sedan from "../../../content/cars/pit-sedan/car.json" with { type: "json" };
const positive = z.number().positive();
const fraction = z.number().min(0).max(1);
export const damageConfig = z
  .object({
    minImpulse: positive,
    impulseScale: positive,
    maxHit: positive,
    contactInterval: positive,
    scrapeImpulse: positive,
    scrapeSpeed: positive,
    scrapeInterval: positive,
    baseRadius: positive,
    depthPerPoint: positive,
    transferRadius: positive,
    minTransfer: fraction,
    health: z.object({
      body: positive,
      panel: positive,
      glass: positive,
      wheel: positive,
      light: positive,
      engine: positive,
    }),
    powerThreshold: fraction,
    smokeThreshold: fraction,
    fireThreshold: fraction,
    wreckBodyFraction: fraction,
    engineTransfer: fraction,
    fuseSeconds: positive,
    ejectImpulse: positive,
    debrisSeconds: positive,
    shakeSeconds: positive,
    smokeInterval: positive,
    particleLimit: positive.int(),
  })
  .parse(file);
export const damageCar = z
  .object({
    toughness: positive,
    parts: z
      .array(
        z.object({
          id: z.string(),
          kind: z.enum(["body", "panel", "glass", "wheel", "light"]),
          color: z.number().int(),
          center: z.tuple([z.number(), z.number(), z.number()]),
          size: z.tuple([positive, positive, positive]),
          maxCrush: positive,
        }),
      )
      .min(1),
  })
  .parse(sedan);
