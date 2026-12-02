import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { config } from "@smashhole/shared";

export function showArena(canvas: HTMLCanvasElement) {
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
  const dirt = new THREE.Mesh(new THREE.CircleGeometry(1, barriers), new THREE.MeshStandardMaterial({ color: 0x9e6240 }));
  dirt.rotation.x = -Math.PI / 2;
  dirt.scale.set(length / 2, width / 2, 1);
  dirt.receiveShadow = true;
  scene.add(dirt);

  // Fit each concrete block to the chord between adjacent points on the oval.
  const walls = new THREE.InstancedMesh(cube, new THREE.MeshStandardMaterial(), barriers);
  const transform = new THREE.Object3D();
  const point = (i: number) => new THREE.Vector3(length / 2 * Math.cos(i * 2 * Math.PI / barriers), 0.8, width / 2 * Math.sin(i * 2 * Math.PI / barriers));
  for (let i = 0; i < barriers; i++) {
    const a = point(i), b = point(i + 1);
    transform.position.addVectors(a, b).multiplyScalar(0.5);
    transform.scale.set(a.distanceTo(b) * 0.99, 1.6, 1);
    transform.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    transform.updateMatrix();
    walls.setMatrixAt(i, transform.matrix);
    walls.setColorAt(i, new THREE.Color(i % 8 < 4 ? 0xc0462b : 0xdfceb0));
  }
  walls.castShadow = walls.receiveShadow = true;
  scene.add(walls);

  for (const side of [-1, 1]) {
    for (let row = 0; row < 6; row++) {
      const h = 1 + row * 0.85;
      box(length * 0.52, h, 1.8, row % 2 ? 0x39494a : 0x59605a, 0, h / 2, side * (width / 2 + 4 + row * 1.7));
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

  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 600);
  camera.position.set(68, 45, 82);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 18;
  controls.maxDistance = 170;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.target.set(0, 1, 0);
  const render = () => renderer.render(scene, camera);
  controls.addEventListener("change", render);
  function resize() {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
    render();
  }
  window.addEventListener("resize", resize);
  controls.update();
  resize();
  canvas.dataset.rendered = "true";
}
