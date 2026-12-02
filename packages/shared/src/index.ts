import { z } from "zod";
import rawConfig from "../../../content/config/game.json" with { type: "json" };

const name = z.string().trim().min(1);
const port = z.number().int().min(1).max(65535);
export const configSchema = z.object({
  names: z.object({ game: name, event: name, driver: name, arena: name }),
  room: z.object({ id: name, capacity: z.number().int().min(2).max(8) }),
  network: z.object({ clientPort: port, serverPort: port }),
  arena: z.object({
    length: z.number().positive(), width: z.number().positive(),
    barriers: z.number().int().min(12).max(512)
  })
});
export const config = configSchema.parse(rawConfig);
export { car, physics } from "./driving.ts";
export { damageConfig, damageCar } from "./damage-config.ts";
export * from "./multiplayer.ts";
export { voiceConfig } from "./voice.ts";

export * from "./garage.ts";
