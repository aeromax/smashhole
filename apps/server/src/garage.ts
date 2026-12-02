import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { carId, garageCar, maxCarBytes, type GarageCar } from "@smashhole/shared";

const bundledRoot = fileURLToPath(new URL("../../../content/cars/", import.meta.url));
const garageRoot = process.env.CAR_CONTENT_DIR || bundledRoot;
const roots = [...new Set([bundledRoot, garageRoot])];
const catalogCache = new Map<string, GarageCar>();
export async function getGarageCar(id: string) {
  if (!carId.safeParse(id).success || id === "pit-sedan") return undefined;
  const cached = catalogCache.get(id);
  if (cached) return cached;
  for (const root of roots) {
    try {
      const result = garageCar.safeParse(JSON.parse(await readFile(join(root, id, "car.json"), "utf8")));
      if (result.success && result.data.id === id) {
        catalogCache.set(id, result.data);
        return result.data;
      }
    } catch { /* Try the next content directory. */ }
  }
}
function digest(text: string) { return createHash("sha256").update(text).digest(); }
function authorized(req: IncomingMessage) {
  const password = process.env.ADMIN_PASSWORD;
  const match = /^Basic ([a-z0-9+/=]+)$/i.exec(req.headers.authorization ?? "");
  if (!password || !match) return false;
  return timingSafeEqual(digest(Buffer.from(match[1], "base64").toString("utf8")), digest(`admin:${password}`));
}
function reply(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

export async function garageIndex(_req: IncomingMessage, res: ServerResponse) {
  try {
    const listings = await Promise.all(roots.map((root) => readdir(root, { withFileTypes: true }).catch(() => [])));
    const ids = new Set(listings.flat().filter((entry) => entry.isDirectory()).map((entry) => entry.name));
    const cars = await Promise.all([...ids].map(async (id) => {
      const car = await getGarageCar(id);
      return car ? { id, name: car.name } : null;
    }));
    const valid = cars.filter((car) => car !== null).sort((a, b) => a.name.localeCompare(b.name));
    reply(res, 200, [{ id: "pit-sedan", name: "Pit Sedan" }, ...valid]);
  } catch {
    reply(res, 503, { error: "The garage is unavailable." });
  }
}

export async function garageAsset(req: IncomingMessage & { params: { id: string; asset: string } }, res: ServerResponse) {
  const id = carId.safeParse(req.params.id);
  const asset = req.params.asset;
  if (id.success && (asset === "car.json" || asset === "car.glb")) {
    for (const root of roots) try {
      const data = await readFile(join(root, id.data, asset));
      res.writeHead(200, { "Cache-Control": "no-store", "Content-Type": asset === "car.glb" ? "model/gltf-binary" : "application/json" });
      res.end(data);
      return;
    } catch { /* A vehicle may have only a built-in model. */ }
  }
  reply(res, 404, { error: "Car asset not found." });
}

export async function garageAuth(req: IncomingMessage, res: ServerResponse) {
  if (!process.env.ADMIN_PASSWORD) return reply(res, 503, { error: "Set ADMIN_PASSWORD on the game server to enable Car Prep." });
  return authorized(req) ? reply(res, 200, { allowed: true }) : reply(res, 401, { error: "Incorrect admin password." });
}

export function encodeCarGlb(car: Pick<GarageCar, "parts">) {
  const meshes = [], nodes = [], bufferViews = [], accessors = [], materials = [], chunks = [];
  let offset = 0;
  for (const part of car.parts) {
    const bytes = Buffer.alloc(part.vertices.length * 4);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    part.vertices.forEach((value, i) => {
      const axis = i % 3;
      min[axis] = Math.min(min[axis], value);
      max[axis] = Math.max(max[axis], value);
      bytes.writeFloatLE(value, i * 4);
    });
    const index: number = meshes.length;
    chunks.push(bytes);
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target: 34962 });
    offset += bytes.length;
    accessors.push({ bufferView: index, componentType: 5126, count: part.vertices.length / 3, type: "VEC3", min, max });
    const srgb = [(part.color >> 16) & 255, (part.color >> 8) & 255, part.color & 255].map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    materials.push({ name: part.paint ? "Body Paint" : part.id, pbrMetallicRoughness: { baseColorFactor: [...srgb, 1], metallicFactor: 0.3, roughnessFactor: 0.57 } });
    meshes.push({ primitives: [{ attributes: { POSITION: index }, material: index }] });
    nodes.push({ mesh: index, name: part.id, translation: part.center });
  }
  const json = JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }],
    buffers: [{ byteLength: offset }], bufferViews, accessors, materials, meshes, nodes });
  const data = Buffer.from(json);
  const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4, 0x20);
  data.copy(padded);
  const header = Buffer.alloc(20), bin = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + padded.length + offset, 8);
  header.writeUInt32LE(padded.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  bin.writeUInt32LE(offset, 0);
  bin.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, padded, bin, ...chunks]);
}

export async function publishCar(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  if (!authorized(req)) return reply(res, 401, { error: "Admin password required." });
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? ""))
    return reply(res, 415, { error: "Send a JSON car record." });
  let body = req.body;
  if (body === undefined) {
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        total += chunk.length;
        if (total > maxCarBytes) {
          // Discard excess input so the client can read the 413 response.
          req.resume();
          reply(res, 413, { error: "Car exceeds the upload limit." });
          return;
        }
        chunks.push(chunk);
      }
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      if (!res.headersSent) reply(res, 400, { error: "Invalid car data." });
      return;
    }
  }
  const car = garageCar.safeParse(body);
  if (!car.success) return reply(res, 400, { error: car.error.issues[0].message });
  if (car.data.id === "pit-sedan" || await getGarageCar(car.data.id))
    return reply(res, 409, { error: "A car with that ID already exists." });
  const stage = join(garageRoot, `.draft-${randomUUID()}`);
  try {
    await mkdir(garageRoot, { recursive: true });
    await mkdir(stage);
    await Promise.all([
      writeFile(join(stage, "car.json"), JSON.stringify(car.data)),
      writeFile(join(stage, "car.glb"), encodeCarGlb(car.data)),
    ]);
    await rename(stage, join(garageRoot, car.data.id));
    catalogCache.set(car.data.id, car.data);
    reply(res, 201, { id: car.data.id });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    reply(res, code === "EEXIST" || code === "ENOTEMPTY" ? 409 : 500, {
      error: code === "EEXIST" || code === "ENOTEMPTY" ? "A car with that ID already exists." : "Could not publish the car.",
    });
  } finally { await rm(stage, { recursive: true, force: true }).catch(() => {}); }
}
