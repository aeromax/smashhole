import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { vertexBounds, type Piece } from "./car-prep-model";

export class CarPrepView {
  private scene = new T.Scene();
  private camera = new T.PerspectiveCamera(40, 1, 0.01, 1e8);
  private shell = new T.Group();
  private ray = new T.Raycaster();
  private renderer: T.WebGLRenderer;
  private orbit: OrbitControls;
  private frameScale = 1;
  private press?: T.Vector2;
  private selected = -1;
  private mode: "orbit" | "brush" | "box" = "orbit";
  private faces = new Set<number>();
  private marks?: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
  onPick?: (index: number) => void;
  onBrush?: (count: number) => void;

  constructor(private canvas: HTMLCanvasElement) {
    this.scene.background = new T.Color(0x191d19);
    this.scene.add(this.shell, new T.HemisphereLight(0xffffff, 0x555344, 2));
    const sun = new T.DirectionalLight(0xffffff, 3);
    sun.position.set(4, 9, 12);
    this.scene.add(sun);
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.camera.position.set(4, 3, 7);
    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = canvas;
      this.renderer.setSize(clientWidth, clientHeight, false);
      this.camera.aspect = clientWidth / Math.max(1, clientHeight);
      this.camera.updateProjectionMatrix();
    });
    resize.observe(canvas);
    canvas.addEventListener("pointerdown", (event) => {
      this.press = new T.Vector2(event.clientX, event.clientY);
      if (this.mode === "brush" && event.button === 0) this.pick(event);
      if (this.mode === "box" && event.button === 0) canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (this.mode === "brush" && event.buttons === 1) this.pick(event);
    });
    canvas.addEventListener("pointerup", (event) => {
      const end = new T.Vector2(event.clientX, event.clientY);
      if (event.button === 0 && this.press) {
        if (this.mode === "orbit" && this.press.distanceTo(end) < 5) this.pick(event);
        if (this.mode === "box") this.box(this.press, end);
      }
      this.press = undefined;
    });
    this.renderer.setAnimationLoop(() => {
      if (!canvas.isConnected) {
        this.renderer.setAnimationLoop(null);
        resize.disconnect();
        this.orbit.dispose();
        this.renderer.dispose();
        return;
      }
      this.orbit.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  draw(pieces: Piece[], selected: number, refit = false) {
    this.clearBrush();
    for (const item of [...this.shell.children] as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[]) {
      item.geometry.dispose();
      item.material.dispose();
      item.removeFromParent();
    }
    this.selected = selected;
    const bounds = new T.Box3();
    pieces.forEach((piece, index) => {
      const geometry = new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(piece.vertices, 3));
      geometry.computeVertexNormals();
      const color = index === selected ? 0xf1f85c : new T.Color().setHSL((index * 0.618) % 1, 0.48, 0.48);
      const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, side: T.DoubleSide }));
      mesh.userData.index = index;
      this.shell.add(mesh);
      if (refit) bounds.union(vertexBounds(piece.vertices));
    });
    if (refit && !bounds.isEmpty()) {
      this.frameScale = bounds.getSize(new T.Vector3()).length();
      this.camera.near = this.frameScale / 1000;
      this.camera.far = this.frameScale * 50;
      this.camera.updateProjectionMatrix();
      bounds.getCenter(this.orbit.target);
      this.camera.position.copy(this.orbit.target).add(new T.Vector3(0.9, 0.65, 1.12).multiplyScalar(this.frameScale));
    }
  }

  setTool(mode: typeof this.mode) {
    this.mode = mode;
    this.orbit.enabled = mode === "orbit";
  }

  private get positions() {
    const mesh = this.shell.children[this.selected] as T.Mesh<T.BufferGeometry> | undefined;
    return mesh?.geometry.getAttribute("position");
  }

  private box(start: T.Vector2, end: T.Vector2) {
    const positions = this.positions;
    if (!positions) return;
    const left = Math.min(start.x, end.x), right = Math.max(start.x, end.x);
    const top = Math.min(start.y, end.y), bottom = Math.max(start.y, end.y);
    const rect = this.canvas.getBoundingClientRect();
    const center = new T.Vector3(), vertex = new T.Vector3();
    for (let i = 0; i < positions.count; i += 3) {
      center.fromBufferAttribute(positions, i).add(vertex.fromBufferAttribute(positions, i + 1))
        .add(vertex.fromBufferAttribute(positions, i + 2)).divideScalar(3).project(this.camera);
      const x = rect.left + (center.x + 1) * rect.width / 2;
      const y = rect.top + (1 - center.y) * rect.height / 2;
      if (x >= left && x <= right && y >= top && y <= bottom) this.faces.add(i / 3);
    }
    this.updateMarks(positions);
  }

  adjustSelection(grow: boolean) {
    const positions = this.positions;
    if (!positions || !this.faces.size) return;
    const shared = new Set<string>();
    const key = (vertex: number) => `${positions.getX(vertex)},${positions.getY(vertex)},${positions.getZ(vertex)}`;
    for (let i = 0; i < positions.count; i++) {
      if (this.faces.has(Math.floor(i / 3)) === grow) shared.add(key(i));
    }
    const next = new Set(this.faces);
    for (let i = 0; i < positions.count; i++) {
      if (!shared.has(key(i))) continue;
      if (grow) next.add(Math.floor(i / 3));
      else next.delete(Math.floor(i / 3));
    }
    this.faces = next;
    this.updateMarks(positions);
  }

  private pick(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2), this.camera);
    const hit = this.ray.intersectObjects(this.shell.children, false)[0];
    if (!hit) return;
    if (this.mode === "orbit") { this.onPick?.(hit.object.userData.index); return; }
    if (hit.object.userData.index !== this.selected || hit.faceIndex == null) return;
    const mesh = hit.object as T.Mesh<T.BufferGeometry>;
    const positions = mesh.geometry.getAttribute("position");
    const center = new T.Vector3(), vertex = new T.Vector3();
    const radius = this.frameScale * 0.055;
    this.faces.add(hit.faceIndex);
    for (let i = 0; i < positions.count; i += 3) {
      center.fromBufferAttribute(positions, i)
        .add(vertex.fromBufferAttribute(positions, i + 1))
        .add(vertex.fromBufferAttribute(positions, i + 2)).divideScalar(3);
      if (center.distanceToSquared(hit.point) < radius * radius) this.faces.add(i / 3);
    }
    this.updateMarks(positions);
  }

  private updateMarks(positions: T.BufferAttribute | T.InterleavedBufferAttribute) {
    const points: number[] = [];
    const vertex = new T.Vector3();
    for (const face of this.faces) {
      for (let offset = 0; offset < 3; offset++) points.push(...vertex.fromBufferAttribute(positions, face * 3 + offset).toArray());
    }
    if (!this.marks) {
      this.marks = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ color: 0xfa724d,
        side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }));
      this.scene.add(this.marks);
    }
    this.marks.geometry.dispose();
    this.marks.geometry = new T.BufferGeometry().setAttribute("position", new T.Float32BufferAttribute(points, 3));
    this.onBrush?.(this.faces.size);
  }

  split(piece: Piece) {
    if (!this.faces.size || this.faces.size === piece.vertices.length / 9) throw new Error("Brush some triangles from the selected piece.");
    const cut: number[] = [], remaining: number[] = [];
    for (let i = 0; i < piece.vertices.length; i += 9) {
      (this.faces.has(i / 9) ? cut : remaining).push(...piece.vertices.slice(i, i + 9));
    }
    piece.vertices = remaining;
    return { ...piece, label: `${piece.label} split`, vertices: cut, wheel: undefined };
  }

  clearBrush() {
    this.faces.clear();
    if (this.marks) {
      this.marks.removeFromParent();
      this.marks.geometry.dispose();
      this.marks.material.dispose();
      this.marks = undefined;
    }
    this.onBrush?.(0);
  }
}
