import { expect, test } from "vitest";
import { rules } from "@smashhole/shared";
import { Match } from "./match";
function room() {
  const m = new Match();
  for (const id of ["Lee", "Max"]) {
    m.join(id, id, "#abcdef");
    m.cars.get(id)!.ready = true;
  }
  return m;
}
test("only the host can start; elimination and credits apply once per life", () => {
  const m = room();
  expect(m.start("Lee", 0)).toBe(true);
  const p = m.cars.get("Lee")!;
  const life = p.life;
  p.attacker = "Max";
  p.hitTime = 500;
  expect(m.wreck(p.id, life, 600)).toBe(true);
  expect(m.wreck(p.id, life, 601)).toBe(false);
  expect(m.winner).toBe("Max");
  expect(m.cars.get("Max")!.score).toBe(4);
  expect(m.start("Max", 700)).toBe(false);
  expect(m.start("Lee", 701)).toBe(true);
  expect(m.wreck(p.id, life, 702)).toBe(false);
  m.wreck(p.id, p.life, 703);
  expect(m.finished).toBe(true);
});
test("timeout ranks surviving cars by health; free roam respawns a new generation", () => {
  const m = room();
  m.start("Lee", 0);
  m.cars.get("Lee")!.damage.engine = 40;
  m.tick(rules.derby.roundMs);
  expect(m.winner).toBe("Max");
  m.free("Lee");
  const p = m.cars.get("Lee")!,
    old = p.life;
  m.wreck(p.id, old, 0);
  m.tick(rules.free.respawnMs - 1);
  expect(p.alive).toBe(false);
  m.tick(rules.free.respawnMs);
  expect(p.life).toBeGreaterThan(old);
  expect(p.alive).toBe(true);
});
