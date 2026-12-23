import * as THREE from 'three';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const MIN_DIST = 9;
const MAX_DIST = 54;
const MIN_POLAR = 0.42; // high tilt
const MAX_POLAR = 1.18; // low grazing angle
const MAP_BOUND = 15.0; // clamps target strictly within 32x32 sector

/**
 * Tilted isometric-style perspective camera rig (32 deg FOV) with smooth
 * inertia damping, zoom-to-cursor, right-drag orbit, middle-drag / WASD pan,
 * and snappy Q / E 90-degree yaw rotation.
 */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;

  private target = new THREE.Vector3(-1.5, 0, -1.0); // frames starter loop cleanly center-screen
  private goalTarget = new THREE.Vector3(-1.5, 0, -1.0);
  private yaw = Math.PI * 0.25; // classic 45 deg isometric yaw
  private goalYaw = Math.PI * 0.25;
  private polar = 0.86; // tilted ~49 deg from vertical
  private goalPolar = 0.86;
  private distance = 22;
  private goalDistance = 22;

  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private ndc = new THREE.Vector2();
  private tmpForward = new THREE.Vector3();
  private tmpRight = new THREE.Vector3();
  private tmpHit = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(32, aspect, 0.8, 220);
    this.applyTransform();
  }

  resize(width: number, height: number): void {
    this.camera.aspect = Math.max(0.1, width / Math.max(1, height));
    this.camera.updateProjectionMatrix();
  }

  reset(): void {
    this.goalTarget.set(-1.5, 0, -1.0);
    this.goalYaw = Math.PI * 0.25;
    this.goalPolar = 0.86;
    this.goalDistance = 22;
  }

  rotateYawStep(stepSign: 1 | -1): void {
    const snap = Math.PI / 2;
    const base = Math.PI * 0.25; // preserve 45-degree isometric diamond framing across Q/E snaps
    this.goalYaw = base + Math.round((this.goalYaw - base) / snap + stepSign) * snap;
  }

  orbitBy(deltaPxX: number, deltaPxY: number): void {
    this.goalYaw -= deltaPxX * 0.0065;
    this.goalPolar = clamp(this.goalPolar - deltaPxY * 0.0055, MIN_POLAR, MAX_POLAR);
  }

  panScreenPixels(deltaPxX: number, deltaPxY: number): void {
    const panScale = this.distance * 0.00145;
    this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.goalTarget.addScaledVector(this.tmpRight, -deltaPxX * panScale);
    this.goalTarget.addScaledVector(this.tmpForward, deltaPxY * panScale);
    this.clampTarget();
  }

  panWorldKeys(forwardAxis: number, rightAxis: number, dt: number): void {
    if (forwardAxis === 0 && rightAxis === 0) return;
    const speed = this.distance * 0.72 * dt;
    this.tmpForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.tmpRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.goalTarget.addScaledVector(this.tmpForward, forwardAxis * speed);
    this.goalTarget.addScaledVector(this.tmpRight, rightAxis * speed);
    this.clampTarget();
  }

  zoomAtScreenPoint(deltaY: number, clientX: number, clientY: number, rect: DOMRect): void {
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hasHit = this.raycaster.ray.intersectPlane(this.groundPlane, this.tmpHit);

    const factor = deltaY > 0 ? 1.12 : 0.89;
    const nextDist = clamp(this.goalDistance * factor, MIN_DIST, MAX_DIST);
    if (hasHit && nextDist !== this.goalDistance) {
      // Shift target smoothly toward cursor hit point proportional to zoom fraction
      const weight = deltaY < 0 ? 0.16 : -0.06;
      this.tmpHit.x = clamp(this.tmpHit.x, -MAP_BOUND, MAP_BOUND);
      this.tmpHit.z = clamp(this.tmpHit.z, -MAP_BOUND, MAP_BOUND);
      this.goalTarget.lerp(this.tmpHit, clamp(weight, -0.08, 0.22));
    }
    this.goalDistance = nextDist;
    this.clampTarget();
  }

  focusWorldPoint(wx: number, wz: number, targetDist = 18): void {
    this.goalTarget.set(clamp(wx, -MAP_BOUND, MAP_BOUND), 0, clamp(wz, -MAP_BOUND, MAP_BOUND));
    this.goalDistance = clamp(targetDist, MIN_DIST, MAX_DIST);
  }

  update(dt: number): void {
    const damp = 1 - Math.exp(-9.5 * dt);
    this.target.lerp(this.goalTarget, damp);
    this.yaw += (this.goalYaw - this.yaw) * damp;
    this.polar += (this.goalPolar - this.polar) * damp;
    this.distance += (this.goalDistance - this.distance) * damp;
    this.applyTransform();
  }

  getTarget(): Readonly<THREE.Vector3> {
    return this.target;
  }

  private clampTarget(): void {
    this.goalTarget.x = clamp(this.goalTarget.x, -MAP_BOUND, MAP_BOUND);
    this.goalTarget.z = clamp(this.goalTarget.z, -MAP_BOUND, MAP_BOUND);
  }

  private applyTransform(): void {
    const sinP = Math.sin(this.polar);
    const x = this.target.x + this.distance * sinP * Math.sin(this.yaw);
    const y = this.target.y + this.distance * Math.cos(this.polar);
    const z = this.target.z + this.distance * sinP * Math.cos(this.yaw);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  }
}
