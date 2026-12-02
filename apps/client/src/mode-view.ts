import * as T from "three";
import { rules, type Lobby, type Role } from "@smashhole/shared";

export function showRole(model: T.Group, role: Role) {
  const previous = model.getObjectByName("role-marker") as T.Mesh | undefined;
  if (previous?.userData.role === role) return;
  if (previous) {
    previous.removeFromParent();
    previous.geometry.dispose();
    (previous.material as T.Material).dispose();
  }
  if (role === "driver") return;
  const truck = role === "juggernaut";
  const geometry = truck
    ? new T.CylinderGeometry(0.25, 0.25, 0.14, 16)
    : new T.CylinderGeometry(0.9, 1.15, 0.08, 20);
  const material = new T.MeshStandardMaterial({
    color: truck ? 0xde9935 : 0x5dee33,
    emissive: truck ? 0x382104 : 0x36aa16,
  });
  const marker = new T.Mesh(geometry, material);
  marker.name = "role-marker";
  marker.userData.role = role;
  marker.position.set(0, truck ? 2.51 : -0.38, truck ? -1.0 : 0);
  marker.castShadow = truck;
  model.add(marker);
}

export class ModeView {
  private readonly plate: T.Mesh;
  private readonly canyon: T.Mesh;
  private readonly flag = new T.Group();
  private readonly bomb: T.Mesh;
  private readonly trail: T.Line;
  private readonly trailPositions = new Float32Array(20 * 3);
  private flight = 0;
  private trailHolder = "";
  private nextTrail = 0;
  private nextBeep = 0;
  private readonly hud = document.querySelector<HTMLElement>("#objective-status")!;
  private readonly title = document.querySelector<HTMLElement>("h1")!;

  private readonly defaultTitle = this.title.textContent;

  constructor(scene: T.Scene) {
    this.plate = new T.Mesh(new T.CylinderGeometry(1, 1, 1, 96), [
      new T.MeshStandardMaterial({ color: 0x75544a }),
      new T.MeshStandardMaterial({ color: 0x9d8076 }),
      new T.MeshStandardMaterial({ color: 0x493331 }),
    ]);
    this.plate.position.y = -0.5;
    this.plate.receiveShadow = true;
    this.canyon = new T.Mesh(
      new T.CylinderGeometry(210, 190, 2, 16),
      new T.MeshStandardMaterial({ color: 0x6d453d }),
    );
    this.canyon.position.y = -24;
    const pole = new T.Mesh(
      new T.CylinderGeometry(0.024, 0.033, 1.8, 8),
      new T.MeshStandardMaterial({ color: 0xdfd1ae }),
    );
    pole.position.y = 0.9;
    const cloth = new T.Mesh(
      new T.PlaneGeometry(0.68, 0.4),
      new T.MeshBasicMaterial({ color: 0xe4fa56, side: T.DoubleSide }),
    );
    cloth.position.set(0.34, 1.47, 0);
    this.flag.add(pole, cloth);
    this.bomb = new T.Mesh(
      new T.IcosahedronGeometry(0.32, 1),
      new T.MeshStandardMaterial({ color: 0x42201c, emissive: 0xf43916 }),
    );
    this.trail = new T.Line(
      new T.BufferGeometry().setAttribute("position", new T.BufferAttribute(this.trailPositions, 3)),
      new T.LineBasicMaterial({ color: 0xe4fa56, transparent: true, opacity: 0.65 }),
    );
    this.trail.frustumCulled = false;
    for (const object of [this.plate, this.canyon, this.flag, this.bomb, this.trail]) {
      object.visible = false;
      scene.add(object);
    }
  }

  update(
    state: Lobby | undefined,
    now: number,
    id: string | undefined,
    pose: (id: string) => T.Object3D | undefined,
    beep: () => void,
  ) {
    const mode = state?.phase === "free" ? undefined : state?.mode;
    const active = state?.phase === "derby";
    const o = state?.objective;
    const owner = state?.drivers.find((p) => p.id === o?.holder);
    const holder = owner ? pose(owner.id) : undefined;
    this.title.textContent = mode === "sumo" ? "The Plate" : this.defaultTitle;
    this.plate.visible = this.canyon.visible = mode === "sumo";
    if (o && this.plate.visible) this.plate.scale.set(o.plateRadius, 1, o.plateRadius);
    this.flag.visible =
      !!o && active && mode === "flag" && (holder ? true : !o.holder && now >= o.availableAt);
    this.bomb.visible = active && mode === "bomb" && !!holder;
    this.trail.visible = this.flag.visible && !!holder;
    if (this.flag.visible && o) {
      if (holder) this.flag.position.copy(holder.position).add(new T.Vector3(0, 0.68, 0));
      else this.flag.position.set(...o.flagAt);
      this.flag.rotation.y = now * 0.002;
    }
    if (this.trail.visible && holder && o && now >= this.nextTrail) {
      if (this.trailHolder !== o.holder) this.flight = 0;
      this.trailHolder = o.holder;
      this.nextTrail = now + 65;
      this.trailPositions.copyWithin(3, 0, this.trailPositions.length - 3);
      this.trailPositions.set([holder.position.x, holder.position.y + 1, holder.position.z]);
      this.flight = Math.min(this.trailPositions.length / 3, this.flight + 1);
      this.trail.geometry.setDrawRange(0, this.flight);
      this.trail.geometry.attributes.position.needsUpdate = true;
    }
    if (this.bomb.visible && holder && o) {
      this.bomb.position.copy(holder.position).add(new T.Vector3(0, 1.6, 0));
      this.bomb.rotation.y = now * 0.004;
      if (o.bombWarning && now >= this.nextBeep) {
        const urgency = T.MathUtils.clamp((now - o.bombWarning) / rules.bomb.warningMs, 0, 1);
        this.nextBeep = now + T.MathUtils.lerp(500, 100, urgency);
        beep();
      }
    }
    let status = "";
    if (o && active) {
      const name = owner?.id === id ? "You" : owner?.nickname;
      if (mode === "flag")
        status = name
          ? name + (name === "You" ? " have the flag" : " has the flag")
          : now < o.availableAt
            ? "Flag returns in " + Math.ceil((o.availableAt - now) / 1000) + "s"
            : "Drive through the flag";
      if (mode === "bomb" && name)
        status =
          (name === "You" ? "You have the bomb" : name + " has the bomb") +
          (o.bombWarning ? " · Fuse running out" : "");
      if (mode === "juggernaut" && name) status = "Juggernaut · " + name;
      if (mode === "sumo") status = "Plate diameter " + Math.round(o.plateRadius * 2) + " m";
      if (mode === "infection")
        status = "Survivors " + state.drivers.filter((p) => p.alive && p.role === "driver").length;
    } else if (mode === "infection" && o?.lastSurvivor) status = "Last survivor · " + o.lastSurvivor;
    this.hud.hidden = !status;
    if (this.hud.textContent !== status) this.hud.textContent = status;
  }
}
