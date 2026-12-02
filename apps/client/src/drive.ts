import { Damage, type Impact, type Vec } from "@smashhole/damage";
import { Contacts } from "./contacts";
import { damageConfig, rules, vehicleFor, wheelIds, type Vehicle } from "@smashhole/shared";
import RAPIER from "@dimforge/rapier3d-compat";
import { car, physics as p, config } from "@smashhole/shared";
import { Quaternion, Vector3 } from "three";

export interface Input {
  gas: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  reset: boolean;
}
export const neutral: Input = { gas: 0, brake: 0, steer: 0, handbrake: false, reset: false };
export const anchors = [1, -1].flatMap((end) =>
  [1, -1].map((side) => new Vector3(side * car.halfTrack, car.anchorHeight, (end * car.wheelbase) / 2)),
);
const { width, run, rise, startZ } = p.ramp;
export const rampVertices = new Float32Array([
  -width / 2,
  0,
  startZ,
  width / 2,
  0,
  startZ,
  -width / 2,
  0,
  startZ + run,
  width / 2,
  0,
  startZ + run,
  -width / 2,
  rise,
  startZ + run,
  width / 2,
  rise,
  startZ + run,
]);
export const rampIndices = [0, 4, 1, 1, 4, 5, 2, 3, 4, 4, 3, 5, 0, 2, 4, 1, 5, 3, 0, 1, 2, 1, 3, 2];

export function wallSegment(i: number) {
  const { length, width, barriers } = config.arena;
  const point = (j: number) =>
    new Vector3(
      (length / 2) * Math.cos((j * 2 * Math.PI) / barriers),
      0.8,
      (width / 2) * Math.sin((j * 2 * Math.PI) / barriers),
    );
  const a = point(i),
    b = point(i + 1);
  return {
    position: a.clone().lerp(b, 0.5),
    yaw: -Math.atan2(b.z - a.z, b.x - a.x),
    length: a.distanceTo(b) * 0.99,
  };
}

function torque(rpm: number, curve: typeof car.torqueCurve) {
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i];
    if (rpm <= r1) {
      const [r0, t0] = curve[i - 1];
      return t0 + (t1 - t0) * Math.max(0, (rpm - r0) / (r1 - r0));
    }
  }
  return curve[curve.length - 1][1];
}

export class Drive {
  claimHit?: (target: string, impulse: number) => void;
  private arena;
  private plate?: RAPIER.Collider;
  private plateRadius = 0;
  speedMultiplier = 1;
  allowFlip = true;
  private massMultiplier = 0;
  proposeHit?: (hit: Impact, attacker: string) => void;
  damage = new Damage();
  readonly contacts = new Contacts();
  onImpact?: (hit: Impact, changes: ReturnType<Damage["apply"]>) => void;
  onScrape?: (point: Vec) => void;
  onWreck?: () => void;
  readonly world = new RAPIER.World({ x: 0, y: -p.gravity, z: 0 });
  readonly body;
  anchors = anchors;
  wheels: RAPIER.DynamicRayCastVehicleController;
  vehicle = vehicleFor();
  speed = 0;
  gear = 0;
  rpm = car.torqueCurve[0][0];
  grounded = 0;
  steer = 0;
  private held = 0;
  private cooldown = 0;
  private forward = new Vector3();
  private up = new Vector3();
  private rotation = new Quaternion();

  constructor(vehicle: Vehicle = vehicleFor()) {
    const w = this.world;
    w.timestep = 1 / p.hz;
    const arena = w.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.arena = arena;
    w.createCollider(
      RAPIER.ColliderDesc.cuboid(config.arena.length, 1, config.arena.width).setTranslation(0, -1, 0),
      arena,
    );
    for (let i = 0; i < config.arena.barriers; i++) {
      const s = wallSegment(i);
      const rotation = { x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) };
      w.createCollider(
        RAPIER.ColliderDesc.cuboid(s.length / 2, 0.8, 0.5)
          .setTranslation(s.position.x, 0.8, s.position.z)
          .setRotation(rotation),
        arena,
      );
    }
    const ramp = RAPIER.ColliderDesc.convexHull(rampVertices);
    if (!ramp) throw new Error("Invalid ramp geometry");
    w.createCollider(ramp, arena);
    const body = w.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(...p.spawn)
        .setLinearDamping(p.drag)
        .setAngularDamping(p.angularDamping)
        .setCcdEnabled(true)
        .setCanSleep(false),
    );
    this.body = body;
    this.wheels = this.install(vehicle);
  }

  useVehicle(vehicle: Vehicle) {
    if (this.vehicle === vehicle) return;
    this.world.removeVehicleController(this.wheels);
    while (this.body.numColliders()) this.world.removeCollider(this.body.collider(0), false);
    this.wheels = this.install(vehicle);
  }

  private install(vehicle: Vehicle) {
    const { tuning: car, wheels: wheelCenters } = vehicle;
    const w = this.world, body = this.body;
    this.vehicle = vehicle;
    this.anchors = vehicle.prepared
      ? wheelCenters.map(([x, y, z]) => new Vector3(x, y + car.springLength, z))
      : anchors;
    this.damage = new Damage(vehicle.damage);
    this.massMultiplier = 0;
    for (const { size, center } of vehicle.colliders) {
      w.createCollider(
        RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2)
          .setTranslation(...center)
          .setDensity(0)
          .setCollisionGroups(0x00040005)
          .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS),
        body,
      );
    }
    this.configureMass(1);
    const wheels = w.createVehicleController(body);
    wheels.indexUpAxis = 1;
    wheels.setIndexForwardAxis = 2;
    this.anchors.forEach((anchor, i) => {
      wheels.addWheel(anchor, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, car.springLength, car.wheelRadius);
      wheels.setWheelSuspensionStiffness(i, car.springStiffness);
      wheels.setWheelSuspensionCompression(i, car.compression);
      wheels.setWheelSuspensionRelaxation(i, car.relaxation);
      wheels.setWheelFrictionSlip(i, car.grip);
      if (vehicle.prepared) wheels.setWheelMaxSuspensionForce(i, 100000);
    });
    return wheels;
  }

  configureMass(multiplier: number) {
    const car = this.vehicle.tuning;
    if (this.massMultiplier === multiplier) return;
    this.massMultiplier = multiplier;
    this.body.setAdditionalMassProperties(
      car.mass * multiplier,
      new Vector3(...car.centerOfMass),
      new Vector3(...car.inertia).multiplyScalar(multiplier),
      new Quaternion(),
      true,
    );
    this.body.recomputeMassPropertiesFromColliders();
  }

  usePlate(radius: number) {
    if (radius === this.plateRadius) return;
    this.plateRadius = radius;
    this.arena.setEnabled(radius === 0);
    if (this.plate) this.world.removeCollider(this.plate, true);
    this.plate = radius
      ? this.world.createCollider(RAPIER.ColliderDesc.cylinder(0.5, radius).setTranslation(0, -0.5, 0))
      : undefined;
  }

  revive(p: [number, number, number], q: [number, number, number, number]) {
    this.damage = new Damage(this.vehicle.damage);
    this.held = 0;
    this.cooldown = 0;
    this.gear = 0;
    this.steer = 0;
    this.speed = 0;
    this.body.setEnabled(true);
    const height = this.vehicle.tuning.wheelRadius - Math.min(...this.vehicle.wheels.map((wheel) => wheel[1]));
    this.body.setTranslation(new Vector3(p[0], this.vehicle.prepared ? Math.max(p[1], height + 0.25) : p[1], p[2]), true);
    this.body.setRotation(new Quaternion(...q), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (let i = 0; i < this.anchors.length; i++) this.wheels.setWheelMaxSuspensionForce(i, 100000);
  }
  step(input: Input) {
    const car = this.vehicle.tuning;
    const dt = this.world.timestep;
    const q = this.rotation.copy(this.body.rotation());
    const forward = this.forward.set(0, 0, 1).applyQuaternion(q);
    const up = this.up.set(0, 1, 0).applyQuaternion(q);
    const vel = this.body.linvel();
    this.speed = forward.dot(vel);
    const abs = Math.abs(this.speed);
    const reverse = input.brake > 0 && this.speed <= p.directionThreshold;
    const braking =
      (input.brake > 0 && !reverse) || (input.gas > 0 && this.speed < -p.directionThreshold);
    const throttle = braking ? 0 : reverse ? -input.brake : input.gas;
    const wheelRpm = (abs * 60) / (2 * Math.PI * car.wheelRadius);
    const engineRpm = () =>
      Math.max(car.torqueCurve[0][0], wheelRpm * car.gearRatios[this.gear] * car.finalDrive);
    if (reverse) this.gear = 0;
    else if (engineRpm() > car.shiftUp && this.gear < car.gearRatios.length - 1) this.gear++;
    else if (engineRpm() < car.shiftDown && this.gear > 0) this.gear--;
    this.rpm = engineRpm();
    const limit = reverse ? car.reverseSpeedKph : car.topSpeedKph;
    const force =
      abs * 3.6 >= limit * this.speedMultiplier
        ? 0
        : (this.massMultiplier *
            throttle *
            torque(this.rpm, car.torqueCurve) *
            car.gearRatios[this.gear] *
            car.finalDrive) /
          car.wheelRadius;
    this.steer +=
      ((input.steer * p.steerAngle) / (1 + abs * p.steerFalloff) - this.steer) *
      (1 - Math.exp(-p.steerResponse * dt));
    for (let i = 0; i < this.anchors.length; i++) {
      const front = i < 2;
      const wheelId = wheelIds[i];
      const health = (this.damage.health.get(wheelId) ?? 0) / damageConfig.health.wheel;
      if (health === 0) {
        this.wheels.setWheelEngineForce(i, 0);
        this.wheels.setWheelFrictionSlip(i, 0);
        this.wheels.setWheelBrake(i, 0);
        this.wheels.setWheelMaxSuspensionForce(i, 0);
        continue;
      }
      const driven =
        car.drivetrain === "AWD" || (front ? car.drivetrain === "FWD" : car.drivetrain === "RWD");
      this.wheels.setWheelEngineForce(
        i,
        driven ? (force * this.damage.power) / (car.drivetrain === "AWD" ? 4 : 2) : 0,
      );
      this.wheels.setWheelBrake(
        i,
        braking
          ? p.brakeImpulse * Math.max(input.gas, input.brake)
          : !front && input.handbrake
            ? p.handbrakeImpulse
            : 0,
      );
      this.wheels.setWheelSteering(
        i,
        front ? this.steer + (1 - health) * (i % 2 === 0 ? 0.08 : -0.08) : 0,
      );
      this.wheels.setWheelFrictionSlip(i, !front && input.handbrake ? car.handbrakeGrip : car.grip);
    }
    this.wheels.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC);
    this.grounded = this.anchors.filter((_, i) => this.wheels.wheelIsInContact(i)).length;
    const localTorque = this.grounded
      ? new Vector3(0, 0, forward.x * up.z - forward.z * up.x).multiplyScalar(-p.antiRoll)
      : new Vector3(input.brake - input.gas, 0, -input.steer).multiplyScalar(p.airTorque);
    this.body.applyTorqueImpulse(localTorque.applyQuaternion(q).multiplyScalar(dt), true);
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.held =
      this.allowFlip &&
      input.reset &&
      (up.y < 0 || Math.hypot(vel.x, vel.y, vel.z) < p.resetSpeed) &&
      !this.cooldown
        ? this.held + dt
        : 0;
    if (this.held >= p.resetHold) {
      const pos = this.body.translation(),
        yaw = Math.atan2(forward.x, forward.z);
      const fraction = Math.max(0, Math.min(1, (pos.z - startZ) / run));
      const floor = Math.abs(pos.x) <= width / 2 && pos.z <= startZ + run ? rise * fraction : 0;
      this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      this.body.setTranslation({ x: pos.x, y: Math.max(pos.y, floor + p.spawn[1]), z: pos.z }, true);
      this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      this.gear = 0;
      this.held = 0;
      this.cooldown = p.resetCooldown;
    }
    this.world.step(this.contacts.queue);
    const contact = this.contacts.read(this.world, this.body, abs, this.vehicle.damage);
    if (contact.hit) {
      if (this.contacts.attacker) {
        const boost = contact.hit.impulse * rules.network.remoteHitBoost;
        const direction = new Vector3(...contact.hit.localDir).applyQuaternion(this.body.rotation());
        this.body.applyImpulse(direction.multiplyScalar(boost), true);
      }
      const outward = new Vector3(...contact.hit.localDir).applyQuaternion(this.body.rotation());
      const attacker = this.contacts.attacker;
      const otherVelocity = this.contacts.otherVelocity;
      const outgoing =
        attacker && otherVelocity && outward.dot(vel) < -Math.max(0, outward.dot(otherVelocity));
      if (outgoing) this.claimHit?.(attacker, contact.hit.impulse);
      if (this.proposeHit) this.proposeHit(contact.hit, outgoing ? "" : attacker);
      else {
        const changes = this.damage.apply(contact.hit);
        this.onImpact?.(contact.hit, changes);
      }
    }
    if (contact.scrape) this.onScrape?.(contact.scrape);
    if (this.damage.tick(dt)) this.onWreck?.();
  }
}
