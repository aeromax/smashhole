import { mkdir, writeFile } from "node:fs/promises";
import { BoxGeometry, CylinderGeometry } from "three";
import { prepareCar, guessWheels, type Piece, type Tuning } from "../src/car-prep-model";
import { encodeCarGlb } from "../../server/src/garage";

type Vec = [number, number, number];
function shell(name: string, kind: Piece["kind"], size: Vec, center: Vec, color: number, paint = false, taper = 0) {
  const geometry = new BoxGeometry(...size, 3, 2, 4).toNonIndexed();
  const positions = geometry.getAttribute("position");
  for (let i = 0; i < positions.count; i++) {
    const offset = Math.max(0, positions.getY(i) / size[1] + 0.5);
    positions.setX(i, positions.getX(i) * (1 - taper * offset));
    positions.setZ(i, positions.getZ(i) * (1 - taper * offset));
  }
  geometry.translate(...center);
  return { label: name, kind, color, paint, vertices: Array.from(positions.array) };
}
const starters = [
  { name: "Shitbox Deluxe", length: 3.55, width: 1.49, roof: 0.8, wheel: 0.28, color: 0xa0a375, mass: 880, power: 0.75, speed: 120, toughness: 1.19, drivetrain: "FWD", cabZ: -0.22, cabDepth: 1.78, rear: "Hatch" },
  { name: "Weekend Muscle", length: 4.85, width: 1.89, roof: 0.62, wheel: 0.34, color: 0x91352b, mass: 1580, power: 1.7, speed: 190, toughness: 0.86, drivetrain: "RWD", cabZ: -0.48, cabDepth: 1.65, rear: "Trunk" },
  { name: "Mall Crawler", length: 5.2, width: 1.98, roof: 1.0, wheel: 0.43, color: 0x345271, mass: 2050, power: 1.7, speed: 144, toughness: 0.72, drivetrain: "AWD", cabZ: 0.42, cabDepth: 1.7, rear: "Pickup" },
  { name: "Municipal Menace", length: 6.4, width: 2.42, roof: 1.33, wheel: 0.47, color: 0x6a793a, mass: 1250, power: 1.3, speed: 112, toughness: 0.75, drivetrain: "RWD", cabZ: 1.6, cabDepth: 1.8, rear: "Refuse" },
  { name: "Last Ride Hearse", length: 5.77, width: 1.88, roof: 0.91, wheel: 0.36, color: 0x34304a, mass: 1860, power: 1.28, speed: 151, toughness: 0.84, drivetrain: "RWD", cabZ: -0.51, cabDepth: 3.5, rear: "Hearse" },
] as const;

for (const v of starters) {
  const { name, length, width, roof, wheel, color, cabZ, cabDepth, rear } = v;
  const floor = wheel * 1.45, height = wheel * 1.9;
  const end = length * 0.5;
  const trim = 0x2b2825, metal = 0x7e7869;
  const parts: Piece[] = [
    shell("Body sill", "body", [width, height, length * 0.96], [0, floor, 0], color, true, 0.03),
    shell("Cabin", "body", [width * 0.87, roof, cabDepth], [0, floor + height * 0.37 + roof / 2, cabZ], color, true, rear === "Refuse" ? 0.05 : 0.18),
    shell("Engine hood", "panel", [width * 0.94, 0.14, end - cabZ - cabDepth * 0.35], [0, floor + height / 2, (end + cabZ + cabDepth * 0.35) / 2], color, true, 0.04),
    shell("Windshield", "glass", [width * 0.68, roof * 0.5, 0.06], [0, floor + height / 2 + roof * 0.53, cabZ + cabDepth * 0.46], 0x577478),
    shell("Front bumper", "panel", [width * 1.02, 0.18, 0.16], [0, floor * 0.82, end - 0.08], metal),
    shell("Rear bumper", "panel", [width * 1.02, 0.18, 0.16], [0, floor * 0.82, -end + 0.08], metal),
    shell("Grille", "panel", [width * 0.6, height * 0.32, 0.07], [0, floor + 0.15, end * 0.97], trim),
  ];
  for (const side of [1, -1]) {
    parts.push(
      shell("Headlamp", "light", [width * 0.16, 0.13, 0.07], [side * width * 0.37, floor + height * 0.29, end * 0.978], 0xffe7b8),
      shell("Tail lamp", "light", [width * 0.18, 0.1, 0.07], [side * width * 0.38, floor + height * 0.18, -end * 0.975], 0x9f2114),
      shell("Door", "panel", [0.1, height * 0.57, Math.min(cabDepth, 1.35)], [side * width * 0.48, floor + height * 0.12, cabZ + (rear === "Hearse" ? 0.8 : 0)], color, true),
      shell("Side window", "glass", [0.08, roof * 0.36, Math.min(cabDepth * 0.64, 1.2)], [side * width * (rear === "Refuse" ? 0.425 : 0.39), floor + height * 0.38 + roof * 0.58, cabZ + (rear === "Hearse" ? 0.65 : 0)], 0x475759),
    );
    if (rear === "Pickup") parts.push(shell("Bed rail", "panel", [0.11, 0.34, 1.35], [side * width * 0.46, floor + height * 0.56, -1.72], color, true));
    if (rear === "Hearse") parts.push(shell("Hearse quarter glass", "glass", [0.08, 0.29, 0.93], [side * width * 0.385, floor + height * 0.38 + roof * 0.59, -1.75], 0x2e3434));
    for (const axle of [1, -1]) {
      const wheelGeometry = new CylinderGeometry(wheel, wheel, wheel * 0.65, 10).rotateZ(Math.PI / 2).toNonIndexed();
      wheelGeometry.translate(side * width * 0.48, 0, axle * end * 0.66);
      parts.push({ label: "Wheel", kind: "wheel", color: 0x232422, paint: false, vertices: Array.from(wheelGeometry.getAttribute("position").array) });
    }
  }
  if (rear === "Refuse") {
    parts.push(shell("Compactor hopper", "body", [width * 0.97, 1.8, 3.05], [0, 1.75, -1.2], 0x606b34, true, 0.08));
    parts.push(shell("Compactor gate", "panel", [width * 0.86, 1.19, 0.28], [0, 1.62, -2.8], 0x676a40));
    for (const z of [-2.38, -1.72, -1.08, -0.42]) {
      for (const side of [1, -1]) parts.push(shell("Hopper brace", "panel", [0.12, 1.27, 0.18], [side * width * 0.46, 1.8, z], 0x434b2d));
    }
  } else if (rear === "Pickup") {
    parts.push(shell("Tailgate", "panel", [width * 0.92, 0.37, 0.12], [0, floor + height * 0.58, -end * 0.93], color, true));
  } else {
    parts.push(shell(rear, "panel", [width * 0.89, 0.17, 0.54], [0, floor + height / 2, -end * 0.86], color, true));
  }
  guessWheels(parts);
  const tuning: Tuning = { name, mass: v.mass, power: v.power, topSpeedKph: v.speed, toughness: v.toughness, drivetrain: v.drivetrain };
  const car = prepareCar(parts, tuning, length, -0.12, wheel);
  const path = new URL(`../../../content/cars/${car.id}/`, import.meta.url);
  await mkdir(path, { recursive: true });
  await Promise.all([writeFile(new URL("car.json", path), JSON.stringify(car)), writeFile(new URL("car.glb", path), encodeCarGlb(car))]);
}
