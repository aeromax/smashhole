import { expect, test } from "vitest";
import { rules, type Mode, type Frame, type V3 } from "@smashhole/shared";
import { Match } from "./match";

function setup(mode: Mode) {
  const match = new Match(() => 0);
  const drivers = ["Alex", "Blake", "Casey", "Drew"].map((name) => {
    match.join(name, name, "#654321");
    const driver = match.cars.get(name)!;
    driver.ready = true;
    return driver;
  });
  expect(match.start("Alex", 0, mode)).toBe(true);
  return { match, drivers };
}

function at(life: number, p: V3): Frame {
  return {
    life,
    seq: 1,
    p,
    q: [0, 0, 0, 1],
    v: [0, 0, 0],
    w: [0, 0, 0],
    time: 0,
    steer: 0,
    gas: 0,
    brake: 0,
    spin: 0,
  };
}

test("flag pickup, competing claims, delayed drop and last holder scoring", () => {
  const {
    match,
    drivers: [alex, blake, casey, drew],
  } = setup("flag");
  const f = rules.flag;
  alex.frame = at(alex.life, [0, 0, 0]);
  match.tick(f.countdownMs - 1);
  expect(match.state().objective.holder).toBe("");
  match.tick(f.countdownMs);
  expect(match.state().objective.holder).toBe(alex.id);
  const steal = f.countdownMs + 4000;
  expect(match.claim(blake.id, alex.id, alex.life, f.stealImpulse, steal)).toBe(true);
  expect(match.claim(casey.id, alex.id, alex.life, f.stealImpulse, steal)).toBe(false);
  expect(match.claim(drew.id, blake.id, blake.life, f.stealImpulse, steal + 100)).toBe(false);
  expect(alex.score).toBe(4);
  blake.frame = at(blake.life, [8, 0, 0]);
  casey.frame = at(casey.life, [8, 0, 0]);
  match.wreck(blake.id, blake.life, steal + 1000);
  match.tick(steal + 1000 + f.dropMs - 1);
  expect(match.state().objective.holder).toBe("");
  match.tick(steal + 1000 + f.dropMs);
  expect(match.state().objective.holder).toBe(casey.id);
  match.tick(f.roundMs);
  expect(match.winner).toBe(casey.id);
  expect(match.finished).toBe(true);
});

test("bomb passes without resetting its fuse and selects the next survivor on explosion", () => {
  const {
    match,
    drivers: [alex, blake, casey, drew],
  } = setup("bomb");
  const b = rules.bomb;
  expect(match.claim(alex.id, blake.id, blake.life, b.passImpulse, 200)).toBe(true);
  expect(match.claim(blake.id, alex.id, alex.life, b.passImpulse, 400)).toBe(false);
  expect(match.state().ends).toBe(0);
  match.tick(b.minFuseMs - b.warningMs);
  expect(match.state().objective.bombWarning).toBeTruthy();
  match.tick(b.minFuseMs);
  expect(blake.alive).toBe(false);
  match.tick(2 * b.minFuseMs);
  expect(alex.alive).toBe(false);
  match.tick(3 * b.minFuseMs);
  expect(casey.alive).toBe(false);
  expect(match.winner).toBe(drew.id);
  expect(drew.score).toBe(1);
});

test("sumo shrinks every interval and resolves a best-of-five by surviving falls", () => {
  const { match, drivers } = setup("sumo");
  const s = rules.sumo;
  for (let round = 0; round < s.roundWins; round++) {
    const now = round * 100000;
    if (round) expect(match.start("Alex", now, "sumo")).toBe(true);
    match.tick(now + s.ringMs);
    expect(match.state().objective.plateRadius).toBe(s.radius - s.ringWidth);
    for (const driver of drivers.slice(1)) driver.frame = at(driver.life, [0, s.fallHeight - 1, 0]);
    match.tick(now + s.ringMs + 1);
    expect(match.winner).toBe("Alex");
  }
  expect(drivers[0].score).toBe(s.roundWins);
  expect(match.finished).toBe(true);
});

test("juggernaut wrecks count and the driver landing the killing blow takes over", () => {
  const {
    match,
    drivers: [alex, blake, casey],
  } = setup("juggernaut");
  const j = rules.juggernaut;
  expect(alex.role).toBe("juggernaut");
  casey.attacker = alex.id;
  casey.hitTime = 5;
  match.wreck(casey.id, casey.life, 10);
  alex.attacker = blake.id;
  alex.hitTime = 20;
  match.wreck(alex.id, alex.life, 25);
  expect(alex.score).toBe(j.wreckPoints);
  expect(blake.score).toBe(j.takeoverPoints);
  expect(blake.role).toBe("juggernaut");
  expect(alex.role).toBe("driver");
  match.tick(j.roundMs);
  expect(match.winner).toBe(blake.id);
});

test("infection passes through heavy hits, records the last survivor and scores both win paths", () => {
  for (const finishInfected of [false, true]) {
    const {
      match,
      drivers: [alex, blake, casey, drew],
    } = setup("infection");
    const i = rules.infection;
    expect(match.claim(alex.id, blake.id, blake.life, i.infectImpulse, 100)).toBe(true);
    expect(match.claim(blake.id, casey.id, casey.life, i.infectImpulse, 200)).toBe(true);
    expect(match.state().objective.lastSurvivor).toBe(drew.nickname);
    if (finishInfected) {
      expect(match.claim(casey.id, drew.id, drew.life, i.infectImpulse, 300)).toBe(true);
      expect(match.winner).toBe("Infected");
      expect(alex.score).toBe(1);
    } else {
      match.tick(i.roundMs);
      expect(match.winner).toBe("Survivors");
      expect(alex.score).toBe(0);
    }
    expect(drew.score).toBe(1);
  }
});
