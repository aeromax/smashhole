import { ModeView, showRole } from "./mode-view";
import { Session } from "./room";
import { Peer, paint, disposeModel } from "./peers";
import { rules, spawnPose, fireRadius, type Frame } from "@smashhole/shared";
import { enginePlume } from "./engine-plume";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { config } from "@smashhole/shared";

import RAPIER from "@dimforge/rapier3d-compat";
import { physics } from "@smashhole/shared";
import { Drive, rampVertices, rampIndices, wallSegment, neutral } from "./drive";
import { controls } from "./controls";
import { GameAudio } from "./audio";
import { VoiceChat } from "./voice";
import { engineAudio } from "./engine";
import { crashEffects } from "./crash-effects";
import { damageConfig, vehicleFor, type Vehicle } from "@smashhole/shared";
import { sedan } from "./sedan";

export async function showArena(canvas: HTMLCanvasElement, session: Session, vehicle = vehicleFor()) {
  await RAPIER.init();
  const drive = new Drive(vehicle);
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

  const pit = new THREE.Group();
  scene.add(pit);
  const cube = new THREE.BoxGeometry();
  function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(cube, new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    pit.add(mesh);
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
  pit.add(dirt);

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
  pit.add(walls);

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
  pit.add(jump);
  const modeView = new ModeView(scene);
  let model = sedan(vehicle);
  canvas.dataset.vehicle = vehicle.prepared?.id ?? "pit-sedan";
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
  const mixer = new GameAudio();
  const audio = engineAudio(document.querySelector<HTMLButtonElement>("#sound")!, mixer);
  const voice = new VoiceChat(session, mixer);
  const voiceForward = new THREE.Vector3();
  const voiceUp = new THREE.Vector3();
  const plume = enginePlume(scene);
  const exhaust = new THREE.Vector3();
  let effects = crashEffects(scene, drive, model, audio.effect);
  const integrity = document.querySelector<HTMLElement>("#integrity")!;
  const engineStatus = document.querySelector<HTMLElement>("#engine-status")!;
  const restart = document.querySelector<HTMLButtonElement>("#restart")!;
  restart.addEventListener("click", () => {
    if (!session.room) location.reload();
  });
  if (vehicle.prepared) {
    drive.revive(physics.spawn, [0, 0, 0, 1]);
  }
  drive.onImpact = (hit, changes) => {
    effects.impact(hit, changes);
    const remaining = drive.damage.model.parts.reduce(
      (total, part) => total + (drive.damage.health.get(part.id) ?? 0),
      0,
    );
    const initial = drive.damage.model.parts.reduce((total, part) => total + damageConfig.health[part.kind], 0);
    integrity.textContent = String(Math.round((100 * remaining) / initial));
  };
  drive.onScrape = (point) => effects.scrape(point);
  drive.onWreck = () => {
    effects.wreck();
    if (session.room) session.room.send("wreck", session.self?.life);
    restart.hidden = !!session.room;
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
  const peers = new Map<string, Peer>();
  let localLife = -1,
    localIndex = 0,
    seq = 0,
    lastSent = 0;
  const clock = document.querySelector<HTMLElement>("#race-clock")!;
  const telemetry = document.querySelector<HTMLElement>("#opponents")!;
  const fire = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 2.2, 96, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xff6526,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  fire.visible = false;
  fire.position.y = 1;
  scene.add(fire);
  const reset = (slot: number, color: string, next: Vehicle) => {
    effects.dispose();
    disposeModel(model);
    const pose = spawnPose(slot);
    drive.useVehicle(next);
    drive.revive(pose.p, pose.q);
    model = sedan(next);
    canvas.dataset.vehicle = next.prepared?.id ?? "pit-sedan";
    model.body.name = session.self?.id ?? "practice";
    paint(model, color);
    model.body.position.set(...pose.p);
    model.body.quaternion.set(...pose.q);
    scene.add(model.body);
    effects = crashEffects(scene, drive, model, audio.effect);
    previous.copy(drive.body.translation());
    rotation.set(...pose.q);
    localIndex = 0;
    seq = 0;
    integrity.textContent = "100";
    restart.hidden = true;
  };
  session.onState = () => {
    const state = session.state,
      me = session.self;
    if (me && localLife !== me.life) {
      localLife = me.life;
      reset(me.slot, me.paint, session.vehicle(me.carId));
    }
    if (!me && localLife !== -1) {
      localLife = -1;
      reset(0, "#ea6627", vehicle);
    }
    const sumo = state?.mode === "sumo" && state.phase !== "free";
    pit.visible = !sumo;
    drive.usePlate(sumo ? state.objective.plateRadius : 0);
    const garage = document.querySelector<HTMLSelectElement>("#garage");
    if (garage) garage.disabled = !!session.room;
    drive.speedMultiplier =
      state?.phase === "derby" && state.mode === "flag" && state.objective.holder === me?.id
        ? rules.flag.speedMultiplier
        : 1;
    drive.allowFlip = me?.role !== "juggernaut";
    drive.configureMass(
      sumo
        ? rules.sumo.massMultiplier
        : me?.role === "juggernaut"
          ? rules.juggernaut.massMultiplier
          : me?.role === "infected"
            ? rules.infection.massMultiplier
            : 1,
    );
    showRole(model.body, me?.role ?? "driver");
    drive.claimHit = me
      ? (target, impulse) => {
          const peer = peers.get(target);
          if (peer) session.room?.send("hit-claim", { victim: target, life: peer.driver.life, impulse });
        }
      : undefined;
    drive.proposeHit = me ? (hit, attacker) => session.hit(hit, attacker) : undefined;
    if (me && !me.alive) {
      if (!drive.damage.wrecked && me.life === localLife && state?.phase !== "free") {
        drive.damage.wrecked = true;
        effects.wreck();
      }
      drive.body.setEnabled(false);
    }
    for (const [id, peer] of peers) {
      const p = state?.drivers.find((d) => d.id === id);
      if (!p || p.life !== peer.driver.life) {
        peer.dispose();
        peers.delete(id);
      } else {
        peer.model.body.visible = p.online;
        peer.body.setEnabled(p.online && p.alive);
      }
    }
    for (const p of state?.drivers ?? []) {
      if (p.id === me?.id || !p.online) continue;
      let peer = peers.get(p.id);
      if (!peer) {
        peer = new Peer(p, scene, drive, session.vehicle(p.carId));
        peers.set(p.id, peer);
      }
      showRole(peer.model.body, p.role);
      if (!p.alive) peer.wreck();
    }
    telemetry.replaceChildren(
      ...Array.from(peers, ([id, p]) => {
        const line = document.createElement("li");
        line.dataset.driver = id;
        line.textContent = p.driver.nickname;
        return line;
      }),
    );
  };
  session.onFrame = (id, f) => {
    const peer = peers.get(id);
    if (peer?.driver.life === f.life) peer.push(f, performance.now());
  };
  session.onStrike = (s) => {
    if (s.id === session.self?.id && s.life === localLife && s.index > localIndex) {
      localIndex = s.index;
      const changes = drive.damage.apply(s.hit);
      drive.onImpact?.(s.hit, changes);
    } else {
      const peer = peers.get(s.id);
      if (peer?.driver.life === s.life) peer.apply(s);
    }
  };
  session.onState();
  session.room?.send("sync");
  renderer.setAnimationLoop((now: number) => {
    const elapsed = Math.max(0, Math.min((now - last) / 1000, physics.maxCatchupSteps * dt));
    last = now;
    accumulator += elapsed;
    const paused =
      !!session.room &&
      (!session.connected || !session.self?.alive || session.state?.phase === "results");
    const input = paused || drive.damage.wrecked || orbit.enabled ? neutral : readInput();
    while (accumulator >= dt) {
      previous.copy(drive.body.translation());
      rotation.copy(drive.body.rotation());
      for (const peer of peers.values()) peer.sample(now);
      if (!session.room || drive.body.isEnabled()) drive.step(input);
      else drive.world.step();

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
      wheel.position.y = drive.anchors[i].y - (drive.wheels.wheelSuspensionLength(i) ?? drive.vehicle.tuning.springLength);
      wheel.rotation.order = "YXZ";
      wheel.rotation.y = drive.wheels.wheelSteering(i) ?? 0;
      wheel.rotation.x = drive.wheels.wheelRotation(i) ?? 0;
    });
    const follow =
      session.self && !session.self.alive
        ? (Array.from(peers.values()).find((p) => !p.damage.wrecked)?.model.body ?? model.body)
        : model.body;
    if (!orbit.enabled) {
      direction.set(0, 0, 1).applyQuaternion(follow.quaternion);
      direction.y = 0;
      direction.normalize();
      desired.copy(follow.position).addScaledVector(direction, -physics.camera.distance);
      desired.y += physics.camera.height;
      camera.position.lerp(desired, 1 - Math.exp(-physics.camera.response * elapsed));
      target.copy(follow.position).addScaledVector(direction, physics.camera.lookAhead);
      target.y += 0.5;
      camera.lookAt(target);
      camera.fov =
        physics.camera.fov +
        (physics.camera.fastFov - physics.camera.fov) *
          Math.min(1, (Math.abs(drive.speed) * 3.6) / drive.vehicle.tuning.topSpeedKph);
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
    const state = session.state;
    const remaining = state ? state.ends - Date.now() - session.clockOffset : 0;
    modeView.update(
      state,
      Date.now() + session.clockOffset,
      session.self?.id,
      (id) => (id === session.self?.id ? model.body : peers.get(id)?.model.body),
      () => audio.effect(0.3, "beep"),
    );
    fire.visible = state?.phase === "derby" && state.mode === "derby" && fireRadius(remaining) < 1;
    if (fire.visible) {
      const r = fireRadius(remaining);
      fire.scale.set((config.arena.length * r) / 2, 1, (config.arena.width * r) / 2);
    }
    clock.textContent =
      state?.phase === "derby" && state.ends
        ? "Round " +
          state.round +
          " · " +
          Math.floor(Math.max(0, remaining) / 60000) +
          ":" +
          String(Math.floor(Math.max(0, remaining) / 1000) % 60).padStart(2, "0")
        : "";
    for (const peer of peers.values()) peer.update(elapsed);
    if (now - lastSent >= 1000 / rules.network.snapshotHz && session.self && session.connected) {
      lastSent = now;
      if (!paused) {
        const f: Frame = {
          life: localLife,
          seq: ++seq,
          time: now,
          p: new THREE.Vector3().copy(drive.body.translation()).toArray(),
          q: new THREE.Quaternion().copy(drive.body.rotation()).toArray(),
          v: new THREE.Vector3().copy(drive.body.linvel()).toArray(),
          w: new THREE.Vector3().copy(drive.body.angvel()).toArray(),
          steer: drive.steer,
          gas: input.gas,
          brake: input.brake,
          spin: drive.wheels.wheelRotation(0) ?? 0,
        };
        session.frame(f);
      }
      for (const line of Array.from(telemetry.children)) {
        const peer = peers.get((line as HTMLElement).dataset.driver ?? "");
        if (!peer) continue;
        const initial = peer.damage.model.parts.reduce((s, p) => s + damageConfig.health[p.kind], 0);
        const fraction = [...peer.damage.health.values()].reduce((a, b) => a + b, 0) / initial;
        line.textContent =
          peer.driver.nickname +
          " · " +
          Math.round(peer.speed * 3.6) +
          " km/h · Body " +
          Math.round(fraction * 100) +
          "%";
      }
    }
    camera.getWorldDirection(voiceForward);
    voiceUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    voice.update(now, camera.position, voiceForward, voiceUp, (id) => {
      const peer = peers.get(id);
      if (!peer) return undefined;
      return {
        position: peer.voicePosition,
        burning: peer.damage.engine <= damageConfig.health.engine * damageConfig.fireThreshold,
      };
    });
    renderer.render(scene, camera);
    canvas.dataset.rendered = "true";
  });
}
