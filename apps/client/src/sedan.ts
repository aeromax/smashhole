import * as T from "three";
import { car, damageCar, vehicleFor, wheelIds, type Vehicle } from "@smashhole/shared";
import { deform, type Impact, type Part } from "@smashhole/damage";
import { anchors } from "./drive";

export function sedan(vehicle: Vehicle = vehicleFor()) {
  const prepared = vehicle.prepared;
  const body = new T.Group(),
    parts = new Map<string, T.Mesh>(),
    original = new Map<string, Float32Array>();
  const wheels: T.Mesh[] = [];
  for (const part of prepared?.parts ?? damageCar.parts) {
    const isWheel = part.kind === "wheel";
    const meshData = prepared?.parts.find((candidate) => candidate.id === part.id);
    const geometry = meshData ? new T.BufferGeometry().setAttribute(
      "position", new T.Float32BufferAttribute(meshData.vertices, 3),
    ) : isWheel
      ? new T.CylinderGeometry(car.wheelRadius, car.wheelRadius, part.size[0], 20).rotateZ(Math.PI / 2)
      : new T.BoxGeometry(...part.size, 10, 4, 12);
    if (meshData) geometry.computeVertexNormals();
    const material = new T.MeshStandardMaterial({
      color: part.color,
      metalness: 0.3,
      roughness: part.kind === "glass" ? 0.16 : 0.57,
    });
    const mesh = new T.Mesh(geometry, material);
    mesh.position.set(...part.center);
    mesh.name = part.id;
    mesh.userData.paint = meshData?.paint;
    mesh.castShadow = true;
    if (isWheel && !prepared) {
      mesh.position.copy(anchors[wheels.length]);
      const hub = new T.Mesh(
        new T.CylinderGeometry(0.19, 0.19, 0.31, 8).rotateZ(Math.PI / 2),
        new T.MeshStandardMaterial({ color: 0xaaa897 }),
      );
      mesh.add(hub);
      wheels.push(mesh);
    } else if (!isWheel) original.set(part.id, new Float32Array(geometry.attributes.position.array));
    body.add(mesh);
    parts.set(part.id, mesh);
  }
  // Seat and pillars remain visible through broken windows.
  if (prepared) wheelIds.forEach((id) => {
    const mesh = parts.get(id);
    if (mesh) wheels.push(mesh);
  });
  for (const side of prepared ? [] : [-1, 1]) {
    for (const z of [-1.13, 0.63]) {
      const pillar = new T.Mesh(
        new T.BoxGeometry(0.09, 0.59, 0.1),
        new T.MeshStandardMaterial({ color: 0xbd582a }),
      );
      pillar.position.set(side * 0.73, 0.51, z);
      body.add(pillar);
    }
  }
  function dent(part: Part, hit: Impact) {
    const mesh = parts.get(part.id),
      rest = original.get(part.id);
    if (!mesh || !rest) return;
    const geom = mesh.geometry;
    const point = new T.Vector3(...hit.localPoint).sub(mesh.position);
    deform(geom.attributes.position.array as Float32Array, rest, part, {
      ...hit,
      localPoint: point.toArray(),
    });
    geom.attributes.position.needsUpdate = true;
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
  }
  return { body, parts, wheels, dent };
}
