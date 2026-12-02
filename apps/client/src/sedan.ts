import * as T from "three";
import { car } from "@smashhole/shared";
import { anchors } from "./drive";

export function sedan() {
  const body = new T.Group();
  const cube = new T.BoxGeometry();
  function panel(size: number[], xyz: number[], color: number) {
    const m = new T.Mesh(cube, new T.MeshStandardMaterial({ color, metalness: 0.28, roughness: 0.52 }));
    m.scale.set(size[0], size[1], size[2]);
    m.position.set(xyz[0], xyz[1], xyz[2]);
    m.castShadow = true;
    body.add(m);
    return m;
  }
  panel([1.81, 0.46, 4.26], [0, 0, 0], 0xea6627);
  panel([1.66, 0.12, 1.2], [0, 0.28, 1.47], 0x222624);
  const cabin = panel([1.55, 0.6, 1.85], [0, 0.48, -0.26], 0x354349);
  cabin.rotation.x = -0.045;
  panel([1.55, 0.11, 1.7], [0, 0.8, -0.3], 0xe9e2c7);
  for (const side of [-1, 1]) {
    panel([0.08, 0.57, 0.15], [side * 0.77, 0.49, -0.43], 0xd26130);
    panel([0.37, 0.14, 0.06], [side * 0.6, 0.1, 2.14], 0xffdfa1);
    panel([0.42, 0.12, 0.06], [side * 0.6, 0.12, -2.14], 0xc83328);
  }
  for (const end of [-1, 1]) panel([1.87, 0.14, 0.14], [0, -0.13, end * 2.14], 0x373936);
  const tires = new T.CylinderGeometry(car.wheelRadius, car.wheelRadius, 0.26, 18);
  tires.rotateZ(Math.PI / 2);
  const rubber = new T.MeshStandardMaterial({ color: 0x191b1b });
  const hubs = new T.CylinderGeometry(car.wheelRadius * 0.53, car.wheelRadius * 0.53, 0.28, 8);
  hubs.rotateZ(Math.PI / 2);
  const steel = new T.MeshStandardMaterial({ color: 0xa9a99a, metalness: 0.64, roughness: 0.52 });
  const wheels = anchors.map((anchor) => {
    const wheel = new T.Mesh(tires, rubber);
    wheel.add(new T.Mesh(hubs, steel));
    wheel.position.copy(anchor);
    wheel.castShadow = true;
    body.add(wheel);
    return wheel;
  });
  return { body, wheels };
}
