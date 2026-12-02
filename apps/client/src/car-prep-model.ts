import * as T from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { carId, garageCar, maxCarTriangles, wheelIds, type GarageCar } from "@smashhole/shared";

type Vector = [number, number, number];
type Part = GarageCar["parts"][number];
export type Piece = { label: string; vertices: number[]; kind: Part["kind"]; color: number; paint: boolean; wheel?: typeof wheelIds[number] };
export type Tuning = Pick<GarageCar, "name" | "mass" | "power" | "drivetrain" | "topSpeedKph" | "toughness">;

function guessPart(label: string): Part["kind"] {
  if (/wheel|tyre|tire/i.test(label)) return "wheel";
  if (/window|windshield|glass/i.test(label)) return "glass";
  if (/light|lamp/i.test(label)) return "light";
  if (/door|bonnet|hood|trunk|bumper|tailgate/i.test(label)) return "panel";
  return "body";
}

function islands(vertices: number[]) {
  const parents = Array.from({ length: vertices.length / 9 }, (_, index) => index);
  function root(index: number) {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]];
      index = parents[index];
    }
    return index;
  }
  const owners = new Map<string, number>();
  for (let i = 0; i < vertices.length; i += 3) {
    const key = `${Math.round(vertices[i] * 1e5)},${Math.round(vertices[i + 1] * 1e5)},${Math.round(vertices[i + 2] * 1e5)}`;
    const triangle = Math.floor(i / 9);
    const owner = owners.get(key);
    if (owner === undefined) owners.set(key, triangle);
    else parents[root(triangle)] = root(owner);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < parents.length; i++) {
    const part = root(i);
    if (!groups.has(part)) groups.set(part, []);
    groups.get(part)?.push(...vertices.slice(i * 9, i * 9 + 9));
  }
  return groups.size > 24 ? [vertices] : [...groups.values()];
}

export function vertexBounds(vertices: Iterable<number>) {
  const box = new T.Box3();
  const point = new T.Vector3();
  let i = 0;
  for (const value of vertices) {
    point.setComponent(i % 3, value);
    if (i % 3 === 2) box.expandByPoint(point);
    i++;
  }
  return box;
}

export async function importCar(files: File[]) {
  const model = files.find((file) => /\.(glb|gltf|fbx)$/i.test(file.name));
  if (!model) throw new Error("Choose a GLB, glTF or FBX model.");
  if (files.reduce((total, file) => total + file.size, 0) > 32 * 1024 * 1024) throw new Error("Keep the input files under 32 MB.");
  const urls = new Map(files.filter((file) => file !== model).map((file) => [file.name, URL.createObjectURL(file)]));
  const manager = new T.LoadingManager();
  manager.setURLModifier((url) => {
    if (/^(blob:|data:)/i.test(url)) return url;
    const name = decodeURIComponent(url.split("/").pop() ?? "");
    const local = urls.get(name);
    if (!local) throw new Error(`Include ${name} with the model files.`);
    return local;
  });
  const bytes = await model.arrayBuffer();
  let scene: T.Object3D;
  try {
    scene = /\.fbx$/i.test(model.name) ? new FBXLoader(manager).parse(bytes, "") :
      (await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, "")).scene;
  } finally {
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }
  scene.updateMatrixWorld(true);
  const pieces: Piece[] = [];
  const coordinate = new T.Vector3();
  let triangles = 0;
  scene.traverse((node) => {
    if (!(node instanceof T.Mesh)) return;
    const { geometry, material } = node;
    const position = geometry.getAttribute("position");
    if (!position) return;
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: geometry.index?.count ?? position.count, materialIndex: 0 }];
    for (const { start, count, materialIndex } of groups) {
      triangles += Math.floor(count / 3);
      if (triangles > maxCarTriangles) throw new Error(`Reduce the source to ${maxCarTriangles.toLocaleString()} triangles or fewer.`);
      const mat = Array.isArray(material) ? material[materialIndex ?? 0] : material;
      const label = [node.name, mat?.name].filter(Boolean).join(" · ") || `Part ${pieces.length + 1}`;
      const kind = guessPart(label);
      const color = mat?.color instanceof T.Color ? mat.color.getHex() : 0x9b9b9b;
      const vertices: number[] = [];
      const mirrored = node.matrixWorld.determinant() < 0;
      for (let i = start; i + 2 < start + count; i += 3) {
        for (const offset of mirrored ? [0, 2, 1] : [0, 1, 2]) {
          coordinate.fromBufferAttribute(position, geometry.index?.getX(i + offset) ?? i + offset).applyMatrix4(node.matrixWorld);
          vertices.push(coordinate.x, coordinate.y, coordinate.z);
        }
      }
      for (const [index, island] of islands(vertices).entries()) {
        pieces.push({ label: index ? `${label} ${index + 1}` : label, vertices: island, kind, color, paint: kind === "body" });
      }
    }
  });
  if (!pieces.length || pieces.length > 128) throw new Error("Use a model with 1–128 mesh pieces.");
  const bounds = new T.Box3();
  for (const piece of pieces) bounds.union(vertexBounds(piece.vertices));
  const size = bounds.getSize(new T.Vector3());
  if (!Number.isFinite(size.length()) || Math.max(size.x, size.z) < 1e-6) throw new Error("The model has no usable car geometry.");
  if (size.x > size.z) rotatePieces(pieces, "y", Math.PI / 2);
  detectUntaggedWheels(pieces);
  return { pieces, name: model.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").slice(0, 64) };
}

export function rotatePieces(pieces: Piece[], axis: "x" | "y" | "z", angle: number) {
  const point = new T.Vector3();
  const rotation = new T.Vector3();
  rotation[axis] = 1;
  for (const piece of pieces) {
    for (let i = 0; i < piece.vertices.length; i += 3) {
      point.fromArray(piece.vertices, i).applyAxisAngle(rotation, angle).toArray(piece.vertices, i);
    }
    delete piece.wheel;
  }
}

function detectUntaggedWheels(pieces: Piece[]) {
  if (pieces.some((piece) => piece.kind === "wheel")) return;
  const bounds = new T.Box3();
  const boxes = pieces.map((piece) => ({ piece, box: vertexBounds(piece.vertices) }));
  for (const { box } of boxes) bounds.union(box);
  const center = bounds.getCenter(new T.Vector3());
  const size = bounds.getSize(new T.Vector3());
  const corners = new Map<number, { piece: Piece; diameter: number }>();
  for (const { piece, box } of boxes) {
    const pos = box.getCenter(new T.Vector3());
    const extent = box.getSize(new T.Vector3());
    if (pos.y > bounds.min.y + size.y * 0.36 || Math.abs(pos.x - center.x) < size.x * 0.29 ||
        Math.abs(pos.z - center.z) < size.z * 0.16 || extent.x > size.x * 0.24 ||
        extent.y < size.y * 0.12 || extent.z < size.z * 0.06 ||
        extent.y / extent.z < 0.55 || extent.y / extent.z > 1.7) continue;
    const corner = (pos.z > center.z ? 0 : 2) + (pos.x > center.x ? 0 : 1);
    if (extent.y > (corners.get(corner)?.diameter ?? 0)) corners.set(corner, { piece, diameter: extent.y });
  }
  const diameters = Array.from(corners.values(), ({ diameter }) => diameter);
  if (corners.size !== 4 || Math.max(...diameters) / Math.min(...diameters) > 1.45) return;
  for (const [corner, { piece }] of corners) Object.assign(piece, { kind: "wheel", wheel: wheelIds[corner], paint: false });
}

export function guessWheels(pieces: Piece[]) {
  const wheels = pieces.filter((piece) => piece.kind === "wheel");
  if (wheels.length !== 4) return;
  const centers = wheels.map((piece) => ({ piece, center: vertexBounds(piece.vertices).getCenter(new T.Vector3()) }));
  centers.sort((a, b) => b.center.z - a.center.z);
  const bySide = (a: typeof centers[number], b: typeof centers[number]) => b.center.x - a.center.x;
  const ordered = [...centers.slice(0, 2).sort(bySide), ...centers.slice(2).sort(bySide)];
  ordered.forEach(({ piece }, index) => { piece.wheel = wheelIds[index]; });
}

function slug(label: string) { return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
function rounded(value: number) { return Math.round(value * 10000) / 10000; }
function tuple(vector: T.Vector3): Vector { return vector.toArray().map(rounded) as Vector; }

export function prepareCar(pieces: Piece[], tuning: Tuning, length: number, comHeight: number, customRadius?: number) {
  const wheels = wheelIds.map((id) => pieces.find((piece) => piece.kind === "wheel" && piece.wheel === id));
  if (wheels.some((wheel) => !wheel) || pieces.filter((piece) => piece.kind === "wheel").length !== 4) {
    throw new Error("Tag four wheel pieces and assign each a different corner.");
  }
  const boxes = new Map(pieces.map((piece) => [piece, vertexBounds(piece.vertices)]));
  const bounds = new T.Box3();
  for (const box of boxes.values()) bounds.union(box);
  const scale = length / bounds.getSize(new T.Vector3()).z;
  if (!Number.isFinite(scale)) throw new Error("Orient the front of the model toward +Z.");
  const centers = wheels.map((wheel) => boxes.get(wheel!)!.getCenter(new T.Vector3()));
  const radius = customRadius ?? wheels.reduce((sum, wheel) => sum + boxes.get(wheel!)!.getSize(new T.Vector3()).y * scale / 8, 0);
  const center = centers.reduce((sum, value) => sum.add(value), new T.Vector3()).multiplyScalar(0.25);
  center.y += radius * 0.75 / scale;
  const relative = (value: T.Vector3) => value.sub(center).multiplyScalar(scale);
  const parts = pieces.map((piece, index): Part => {
    const box = boxes.get(piece)!;
    const origin = box.getCenter(new T.Vector3());
    const originWithScale = relative(origin.clone());
    const dimensions = box.getSize(new T.Vector3()).multiplyScalar(scale).max(new T.Vector3(0.025, 0.025, 0.025));
    return {
      id: piece.kind === "wheel" && piece.wheel ? piece.wheel : `${slug(piece.label).slice(0, 36).replace(/-$/, "") || "part"}-${index + 1}`,
      kind: piece.kind, paint: piece.paint && (piece.kind === "body" || piece.kind === "panel"),
      color: piece.color, center: tuple(originWithScale), size: tuple(dimensions),
      maxCrush: piece.kind === "body" ? 0.45 : 0.28,
      vertices: piece.vertices.map((value, i) => rounded((value - origin.getComponent(i % 3)) * scale)),
    };
  });
  const body = new T.Box3();
  for (const [piece, box] of boxes) if (piece.kind === "body" || piece.kind === "panel") body.union(box);
  if (body.isEmpty()) throw new Error("Tag at least one body piece.");
  const colliders: GarageCar["colliders"] = [];
  // Fit 3 chord boxes around the front, cabin and rear. Clip each fit to its own section.
  for (let k = 0; k < 3; k++) {
    const section = new T.Box3();
    const lo = body.min.z + (body.max.z - body.min.z) * k / 3;
    const hi = body.min.z + (body.max.z - body.min.z) * (k + 1) / 3;
    for (const [piece, box] of boxes) {
      if ((piece.kind === "body" || piece.kind === "panel") && box.max.z > lo && box.min.z < hi) section.union(box);
    }
    if (section.isEmpty()) section.copy(body);
    section.min.z = lo;
    section.max.z = hi;
    const dimensions = section.getSize(new T.Vector3()).multiplyScalar(scale).max(new T.Vector3(0.08, 0.08, 0.08));
    colliders.push({ center: tuple(relative(section.getCenter(new T.Vector3()))), size: tuple(dimensions) });
  }
  const id = slug(tuning.name).slice(0, 48).replace(/-$/, "");
  if (!carId.safeParse(id).success) throw new Error("Use a name containing letters or numbers.");
  const result = garageCar.safeParse({
    id, ...tuning, centerOfMass: [0, comHeight, 0], wheelRadius: rounded(radius),
    wheels: centers.map((position) => tuple(relative(position))), colliders, parts,
  });
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`${issue.path.join(" ")} · ${issue.message}`);
  }
  return result.data;
}
