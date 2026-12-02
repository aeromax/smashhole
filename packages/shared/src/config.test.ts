import { expect, test } from "vitest";
import { config, configSchema } from "./index";
test("shipped config fits the room and arena contracts", () => {
  expect(config.room.capacity).toBe(8);
  expect(config.arena.length).toBeGreaterThan(config.arena.width);
});
test("invalid room limits fail during startup", () => {
  expect(configSchema.safeParse({ ...config, room: { ...config.room, capacity: 0 } }).success).toBe(false);
});
