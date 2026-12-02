import { enginePlume } from "./engine-plume";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { config } from "@smashhole/shared";

import RAPIER from "@dimforge/rapier3d-compat";
import { car, physics } from "@smashhole/shared";
import { Drive, anchors, rampVertices, rampIndices, wallSegment, neutral } from "./drive";
import { controls } from "./controls";
import { engineAudio } from "./engine";
import { crashEffects } from "./crash-effects";
import { damageConfig, damageCar } from "@smashhole/shared";
import { sedan } from "./sedan";

export async function showArena(canvas: HTMLCanvasElement) {
  await RAPIER.init();
  const drive = new Drive();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf0ba8b);
  scene.fog = new THREE.FogExp2(0xe1a582, 0.005);
  scene.add(new THREE.HemisphereLight(0xffe7ba, 0x72604c, 2));
  const sun = new THREE.DirectionalLight(0xffdc9f, 3.5);
  sun.position.set(-48, 65, 30);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -95, right: 95, top: 85, bottom: -85, far: 220 });
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.06;
  scene.add(sun);

  const cube = new THREE.BoxGeometry();
  function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(cube, new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  }
  const { length, width, barriers } = config.arena;
  box(550, 1, 550, 0x71523e, 0, -0.6, 0);
  const dirt = new THREE.Mesh(
    new THREE.CircleGeometry(1, barriers),
    new THREE.MeshStandardMaterial({ color: 0x9e6240 }),
  );
  dirt.rotation.x = -Math.PI / 2;
  dirt.scale.set(length / 2, width / 2, 1);
  dirt.receiveShadow = true;
  scene.add(dirt);

  // Fit each concrete block to the chord between adjacent points on the oval.
  const walls = new THREE.InstancedMesh(cube, new THREE.MeshStandardMaterial(), barriers);
  const transform = new THREE.Object3D();
  for (let i = 0; i < barriers; i++) {
    const segment = wallSegment(i);
    transform.position.copy(segment.position);
    transform.scale.set(segment.length, 1.6, 1);
    transform.rotation.y = segment.yaw;
    transform.updateMatrix();
    walls.setMatrixAt(i, transform.matrix);
    walls.setColorAt(i, new THREE.Color(i % 8 < 4 ? 0xc0462b : 0xdfceb0));
  }
  walls.castShadow = walls.receiveShadow = true;
  scene.add(walls);

  for (const side of [-1, 1]) {
    for (let row = 0; row < 6; row++) {
      const h = 1 + row * 0.85;
      box(
        length * 0.52,
        h,
        1.8,
        row % 2 ? 0x39494a : 0x59605a,
        0,
        h / 2,
        side * (width / 2 + 4 + row * 1.7),
      );
    }
    for (const x of [-length / 3, length / 3]) {
      const z = side * (width / 2 + 6);
      box(0.55, 16, 0.55, 0x383a38, x, 8, z);
      box(4.5, 1.3, 0.65, 0x302f2c, x, 16, z);
      for (const offset of [-1.4, 0, 1.4]) {
        box(1, 0.85, 0.12, 0xffedbb, x + offset, 16, z - side * 0.38);
      }
    }
  }

  const ramp = new THREE.BufferGeometry();
  ramp.setAttribute("position", new THREE.BufferAttribute(rampVertices, 3));
  ramp.setIndex(rampIndices);
  ramp.computeVertexNormals();
  const jump = new THREE.Mesh(
    ramp.toNonIndexed(),
    new THREE.MeshStandardMaterial({ color: 0xa19a77, flatShading: true }),
  );
  jump.castShadow = jump.receiveShadow = true;
  scene.add(jump);
  const model = sedan();
  scene.add(model.body);
  const camera = new THREE.PerspectiveCamera(physics.camera.fov, 1, 0.1, 600);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false;
  orbit.maxPolarAngle = Math.PI * 0.48;
  orbit.minDistance = 12;
  orbit.maxDistance = 170;
  orbit.enabled = false;
  const cameraButton = document.querySelector<HTMLButtonElement>("#view")!;
  cameraButton.addEventListener("click", () => {
    orbit.enabled = !orbit.enabled;
    if (orbit.enabled) {
      camera.position.set(68, 45, 82);
      orbit.target.set(0, 1, 0);
      orbit.update();
    }
    cameraButton.textContent = orbit.enabled ? "Chase view" : "Arena view";
    cameraButton.blur();
  });
  const audio = engineAudio(document.querySelector<HTMLButtonElement>("#sound")!);
  const plume = enginePlume(scene);
  const exhaust = new THREE.Vector3();
  const effects = crashEffects(scene, drive, model, audio.effect);
  const integrity = document.querySelector<HTMLElement>("#integrity")!;
  const engineStatus = document.querySelector<HTMLElement>("#engine-status")!;
  const restart = document.querySelector<HTMLButtonElement>("#restart")!;
  restart.addEventListener("click", () => location.reload());
  drive.onImpact = (hit, changes) => {
    effects.impact(hit, changes);
    const remaining = damageCar.parts.reduce(
      (total, part) => total + (drive.damage.health.get(part.id) ?? 0),
      0,
    );
    const initial = damageCar.parts.reduce((total, part) => total + damageConfig.health[part.kind], 0);
    integrity.textContent = String(Math.round((100 * remaining) / initial));
  };
  drive.onScrape = effects.scrape;
  drive.onWreck = () => {
    effects.wreck();
    restart.hidden = false;
  };
  const readInput = controls(audio.unlock);
  const hud = document.querySelector<HTMLElement>("#speed")!;
  const gear = document.querySelector<HTMLElement>("#gear")!;
  const dt = 1 / physics.hz;
  let last = performance.now(),
    accumulator = 0;
  const previous = new THREE.Vector3().copy(drive.body.translation());
  const rotation = new THREE.Quaternion().copy(drive.body.rotation());
  const direction = new THREE.Vector3(0, 0, 1),
    desired = new THREE.Vector3(),
    target = new THREE.Vector3();
  camera.position
    .copy(previous)
    .add(new THREE.Vector3(0, physics.camera.height, -physics.camera.distance));
  function resize() {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);
  resize();
  document.addEventListener("visibilitychange", () => {
    last = performance.now();
    accumulator = 0;
  });
  const newRotation = new THREE.Quaternion();
  renderer.setAnimationLoop((now: number) => {
    const elapsed = Math.max(0, Math.min((now - last) / 1000, physics.maxCatchupSteps * dt));
    last = now;
    accumulator += elapsed;
    const input = drive.damage.wrecked || orbit.enabled ? neutral : readInput();
    while (accumulator >= dt) {
      previous.copy(drive.body.translation());
      rotation.copy(drive.body.rotation());
      drive.step(input);
      accumulator -= dt;
    }
    model.body.position.copy(previous).lerp(drive.body.translation(), accumulator / dt);
    model.body.quaternion
      .copy(rotation)
      .slerp(newRotation.copy(drive.body.rotation()), accumulator / dt);
    model.wheels.forEach((wheel, i) => {
      if (wheel.parent !== model.body) return;
      wheel.rotation.z =
        (1 - (drive.damage.health.get(wheel.name) ?? 0) / damageConfig.health.wheel) *
        (i % 2 === 0 ? 0.18 : -0.18);
      wheel.position.y = anchors[i].y - (drive.wheels.wheelSuspensionLength(i) ?? car.springLength);
      wheel.rotation.order = "YXZ";
      wheel.rotation.y = drive.wheels.wheelSteering(i) ?? 0;
      wheel.rotation.x = drive.wheels.wheelRotation(i) ?? 0;
    });
    if (!orbit.enabled) {
      direction.set(0, 0, 1).applyQuaternion(model.body.quaternion);
      direction.y = 0;
      direction.normalize();
      desired.copy(model.body.position).addScaledVector(direction, -physics.camera.distance);
      desired.y += physics.camera.height;
      camera.position.lerp(desired, 1 - Math.exp(-physics.camera.response * elapsed));
      target.copy(model.body.position).addScaledVector(direction, physics.camera.lookAhead);
      target.y += 0.5;
      camera.lookAt(target);
      camera.fov =
        physics.camera.fov +
        (physics.camera.fastFov - physics.camera.fov) *
          Math.min(1, (Math.abs(drive.speed) * 3.6) / car.topSpeedKph);
      camera.updateProjectionMatrix();
    }
    hud.textContent = String(Math.round(Math.abs(drive.speed) * 3.6));
    gear.textContent = drive.speed < -physics.directionThreshold ? "R" : String(drive.gear + 1);
    plume(
      elapsed,
      model.body.localToWorld(exhaust.set(0, 0.45, 1.42)),
      drive.damage.engine / damageConfig.health.engine,
    );
    const shake = effects.update(elapsed);
    if (shake && !orbit.enabled) camera.position.y += (Math.random() - 0.5) * shake * 0.45;
    engineStatus.textContent = drive.damage.wrecked
      ? "Wrecked"
      : drive.damage.fuse !== null
        ? "Engine fuse · " + Math.ceil(drive.damage.fuse) + "s"
        : "Engine " + Math.ceil((100 * drive.damage.engine) / damageConfig.health.engine) + "%";
    audio.update(
      drive.damage.engine <= 0 || drive.damage.wrecked ? 0 : drive.rpm,
      Math.max(input.gas, input.brake),
    );
    renderer.render(scene, camera);
    canvas.dataset.rendered = "true";
  });
}
