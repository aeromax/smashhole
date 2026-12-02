import { carId } from "./garage.ts";
import { z } from "zod";
import raw from "../../../content/config/modes.json" with { type: "json" };
const positive = z.number().positive();
export const rules = z
  .object({
    network: z.object({
      claimWindowMs: positive,
      snapshotHz: z.number().positive(),
      interpolateMs: z.number().positive(),
      extrapolateMs: z.number().positive(),
      reconnectSeconds: z.number().positive(),
      remoteHitBoost: z.number().nonnegative(),
    }),
    free: z.object({ respawnMs: z.number().positive() }),
    flag: z.object({
      roundMs: positive,
      countdownMs: positive,
      dropMs: positive,
      pickupRadius: positive,
      stealImpulse: positive,
      immunityMs: positive,
      speedMultiplier: positive.max(1),
      pointsPerSecond: positive,
    }),
    bomb: z.object({
      minFuseMs: positive,
      maxFuseMs: positive,
      warningMs: positive,
      passImpulse: positive,
      noReturnMs: positive,
    }),
    sumo: z.object({
      radius: positive,
      rings: positive.int(),
      ringMs: positive,
      ringWidth: positive,
      fallHeight: z.number().negative(),
      maxRounds: positive.int(),
      roundWins: positive.int(),
      massMultiplier: positive,
      damageMultiplier: positive,
    }),
    juggernaut: z.object({
      roundMs: positive,
      massMultiplier: positive,
      healthMultiplier: positive,
      wreckPoints: positive,
      takeoverPoints: positive,
    }),
    infection: z.object({ roundMs: positive, infectImpulse: positive, massMultiplier: positive }),
    derby: z.object({
      roundMs: z.number().positive(),
      shrinkStartMs: z.number().positive(),
      finalRadius: z.number().positive().max(1),
      roundWins: z.number().int().positive(),
      maxRounds: z.number().int().positive(),
      winPoints: z.number().positive(),
      wreckPoints: z.number().positive(),
      creditMs: z.number().positive(),
    }),
  })
  .parse(raw);
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];
const vec = z.tuple([z.number(), z.number(), z.number()]);
export const hitSchema = z.object({
  partId: z.string().max(64),
  localPoint: vec,
  localDir: vec,
  magnitude: z.number().positive(),
  impulse: z.number().positive(),
  seed: z.number().int(),
});
export type Hit = z.infer<typeof hitSchema>;
export const profile = z.object({
  nickname: z.string().trim().min(1).max(24),
  paint: z.string().regex(/^#[0-9a-f]{6}$/i),
  carId: carId.default("pit-sedan"),
});
export const modeNames = {
  derby: "Classic Derby",
  flag: "Capture the Flag",
  bomb: "Hot Potato",
  sumo: "Sumo",
  juggernaut: "Juggernaut",
  infection: "Infection",
};
export type Mode = keyof typeof modeNames;
export function isMode(value: unknown): value is Mode {
  return typeof value === "string" && Object.hasOwn(modeNames, value);
}
export type Role = "driver" | "infected" | "juggernaut";
export interface Objective {
  holder: string;
  flagAt: V3;
  availableAt: number;
  bombWarning: number;
  plateRadius: number;
  lastSurvivor: string;
}
export interface Driver {
  id: string;
  nickname: string;
  paint: string;
  carId: string;
  slot: number;
  life: number;
  ready: boolean;
  alive: boolean;
  online: boolean;
  score: number;
  wins: number;
  role: Role;
}
export interface Lobby {
  host: string;
  phase: "free" | "derby" | "results";
  mode: Mode;
  objective: Objective;
  round: number;
  ends: number;
  winner: string;
  finished: boolean;
  drivers: Driver[];
  serverTime: number;
}
export interface Strike {
  id: string;
  life: number;
  index: number;
  hit: Hit;
}
export interface Frame {
  life: number;
  seq: number;
  time: number;
  p: V3;
  q: Q4;
  v: V3;
  w: V3;
  steer: number;
  gas: number;
  brake: number;
  spin: number;
}
// Two integer generation/sequence fields and eighteen float32 values, little endian.
export function pack(f: Frame) {
  const bytes = new Uint8Array(80),
    v = new DataView(bytes.buffer);
  v.setUint32(0, f.life, true);
  v.setUint32(4, f.seq, true);
  [f.time, ...f.p, ...f.q, ...f.v, ...f.w, f.steer, f.gas, f.brake, f.spin].forEach((n, i) => {
    v.setFloat32(8 + i * 4, n, true);
  });
  return bytes;
}
export function unpack(raw: unknown): Frame | null {
  if (raw instanceof ArrayBuffer) raw = new Uint8Array(raw);
  if (!(raw instanceof Uint8Array) || raw.byteLength !== 80) return null;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const values = Array.from({ length: 18 }, (_, i) => view.getFloat32(8 + i * 4, true));
  if (!values.every(Number.isFinite)) return null;
  const q = values.slice(4, 8) as Q4;
  if (Math.abs(Math.hypot(...q) - 1) > 0.02) return null;
  return {
    life: view.getUint32(0, true),
    seq: view.getUint32(4, true),
    time: values[0],
    p: values.slice(1, 4) as V3,
    q,
    v: values.slice(8, 11) as V3,
    w: values.slice(11, 14) as V3,
    steer: values[14],
    gas: values[15],
    brake: values[16],
    spin: values[17],
  };
}
export function spawnPose(slot: number): { p: V3; q: Q4 } {
  const a = slot * Math.PI * 0.75;
  return {
    p: [Math.sin(a) * 29, 1.05, -Math.cos(a) * 27],
    q: [0, -Math.sin(a / 2), 0, Math.cos(a / 2)],
  };
}
export function fireRadius(remaining: number) {
  const d = rules.derby;
  return (
    1 - (1 - d.finalRadius) * Math.max(0, Math.min(1, 1 - remaining / (d.roundMs - d.shrinkStartMs)))
  );
}
