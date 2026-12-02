import { z } from "zod";
import raw from "../../../content/config/voice.json" with { type: "json" };

const positive = z.number().positive();
export const voiceConfig = z
  .object({
    nearDistance: positive,
    farDistance: positive,
    radioLowHz: positive,
    radioHighHz: positive,
    voiceActivityLevel: positive.max(1),
    voiceActivityHoldMs: positive,
  })
  .refine((v) => v.farDistance > v.nearDistance && v.radioHighHz > v.radioLowHz)
  .parse(raw);
