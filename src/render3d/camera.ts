// Orbit-style camera: target on the ground, distance, yaw (rotation) and pitch (tilt).

import * as THREE from 'three';
import { MAP_METERS } from '../config';
import { clamp } from '../rng';

export const MIN_DIST = 22;
export const MAX_DIST = 27000;
export const MIN_PITCH = THREE.MathUtils.degToRad(28);
export const MAX_PITCH = THREE.MathUtils.degToRad(89.5);

export class CamRig {
  target = new THREE.Vector3(MAP_METERS * 0.5, 0, MAP_METERS * 0.75);
  dist = 1400;
  yaw = 0;
  pitch = THREE.MathUtils.degToRad(62);
  heightAt: (x: number, z: number) => number = () => 0;
  private ty = 0;

  constructor(public cam: THREE.PerspectiveCamera) {}

  apply() {
    this.target.x = clamp(this.target.x, 0, MAP_METERS);
    this.target.z = clamp(this.target.z, 0, MAP_METERS);
    this.dist = clamp(this.dist, MIN_DIST, MAX_DIST);
    this.pitch = clamp(this.pitch, MIN_PITCH, MAX_PITCH);
    const gy = Math.max(this.heightAt(this.target.x, this.target.z), 0);
    this.ty += (gy - this.ty) * 0.2;
    const cp = Math.cos(this.pitch);
    this.cam.position.set(
      this.target.x + this.dist * cp * Math.sin(this.yaw),
      this.ty + this.dist * Math.sin(this.pitch),
      this.target.z + this.dist * cp * Math.cos(this.yaw),
    );
    // keep the camera above hills when tilted low
    const under = this.heightAt(this.cam.position.x, this.cam.position.z) + 8;
    if (this.cam.position.y < under) this.cam.position.y = under;
    this.cam.lookAt(this.target.x, this.ty, this.target.z);
  }

  /** Metres per screen pixel at the target. */
  mpp(viewH: number) {
    return (2 * this.dist * Math.tan(THREE.MathUtils.degToRad(this.cam.fov / 2))) / viewH;
  }

  pan(dx: number, dy: number, viewH: number) {
    const m = this.mpp(viewH);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    // dragging down moves you north (screen up) relative to the view; correct for tilt
    const tilt = 1 / Math.max(0.35, Math.sin(this.pitch));
    this.target.x += -rx * dx * m + fx * dy * m * tilt;
    this.target.z += -rz * dx * m + fz * dy * m * tilt;
  }
}
