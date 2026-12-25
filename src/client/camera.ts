// Third-person camera. The client owns yaw and pitch and hands them to the engine in every PilotInput [IN-1].
// With a lock, the camera swings to keep the target in view; the player can still nudge it.
import * as THREE from 'three'
import type { Vec3 } from '../engine/types.ts'

export class ChaseCamera {
  yaw = 0
  pitch = -0.08
  private focus = new THREE.Vector3()
  private pos = new THREE.Vector3()
  private initialised = false
  distance = 19
  height = 6.8
  private fovKick = 0 // degrees added for a quick boost, decaying
  private fovSpeed = 0 // degrees added with ground speed, smoothed
  private lagged = false
  /** Pillars the camera must not sit inside (x, z, radius). */
  obstacles: { x: number; z: number; r: number }[] = []
  /** [CAM-3] The camera stays inside this radius round the arena centre: past it stand the edge's walls and stacks. */
  bound = Infinity

  /** Shorten the boom so a pillar between the focus and the camera does not swallow the view. */
  private clip(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3 {
    let tMin = 1
    const dx = to.x - from.x, dz = to.z - from.z
    const a = dx * dx + dz * dz
    if (a < 1e-6) return to
    for (const p of this.obstacles) {
      const r = p.r * 1.45 + 1.2 // the stacked blocks on a tower overhang its collision radius
      const fx = from.x - p.x, fz = from.z - p.z
      const b = 2 * (fx * dx + fz * dz)
      const c = fx * fx + fz * fz - r * r
      const disc = b * b - 4 * a * c
      if (disc < 0) continue
      const t = (-b - Math.sqrt(disc)) / (2 * a)
      if (t > 0 && t < tMin) tMin = t
    }
    if (Number.isFinite(this.bound) && to.x * to.x + to.z * to.z > this.bound * this.bound) { // leaving the arena
      const b = 2 * (from.x * dx + from.z * dz)
      const c = from.x * from.x + from.z * from.z - this.bound * this.bound
      const disc = b * b - 4 * a * c
      if (c < 0 && disc >= 0) tMin = Math.min(tMin, (-b + Math.sqrt(disc)) / (2 * a))
    }
    if (this.inside) { // [CAM-4] a story level: stop the boom where it would leave the walkable ground (plus a margin)
      const steps = 12
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        if (t >= tMin) break
        if (this.inside(from.x + dx * t, from.z + dz * t) < -this.margin) { tMin = Math.max(0, (i - 1) / steps); break }
      }
    }
    return tMin < 1 ? from.clone().lerp(to, Math.max(0.15, tMin - 0.02)) : to
  }
  /** [CAM-4] depth inside the level's walkable ground (negative outside), or null in an arena. */
  inside: ((x: number, z: number) => number) | null = null
  margin = 2.5

  /** Where the rendered camera sits (no shake): the start of the crosshair ray [GUN-3]. null before the first frame. */
  origin(): { x: number; y: number; z: number } | null {
    return this.initialised ? { x: this.pos.x, y: this.pos.y, z: this.pos.z } : null
  }

  /** A quick boost: widen the view for a moment and let the boom trail the frame (M2b). */
  kick(deg: number): void {
    this.fovKick = Math.max(this.fovKick, deg)
  }

  /** The frame's motion this drawn frame: speed 0..1 of flat out, and whether a quick boost is running. */
  motion(speed01: number, dashing: boolean, dt: number): void {
    this.fovSpeed += (speed01 * 5 - this.fovSpeed) * (1 - Math.exp(-3 * dt))
    this.fovKick = Math.max(0, this.fovKick - dt * 22)
    this.lagged = dashing
  }

  reset(yaw: number): void {
    this.yaw = yaw
    this.pitch = -0.08
    this.initialised = false
  }

  turn(dYaw: number, dPitch: number): void {
    this.yaw += dYaw
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -0.55, 0.65)
  }

  /** Swing toward a lock target (called each tick while locked). */
  track(from: Vec3, to: Vec3, dt: number): void {
    const want = Math.atan2(to.x - from.x, to.z - from.z)
    let d = want - this.yaw
    d = THREE.MathUtils.euclideanModulo(d + Math.PI, Math.PI * 2) - Math.PI
    this.yaw += d * (1 - Math.exp(-6 * dt))
    const dist = Math.hypot(to.x - from.x, to.z - from.z)
    const wantPitch = THREE.MathUtils.clamp(Math.atan2(to.y + 1.5 - (from.y + this.height), dist) , -0.5, 0.5)
    this.pitch += (wantPitch - this.pitch) * (1 - Math.exp(-3 * dt))
  }

  apply(cam: THREE.PerspectiveCamera, frame: Vec3, dt: number, shake: number): void {
    const target = new THREE.Vector3(frame.x, frame.y + this.height, frame.z)
    const k = this.initialised ? 1 - Math.exp(-(this.lagged ? 6 : 12) * dt) : 1 // the boom trails a quick boost
    this.focus.lerp(target, k)
    if (!this.initialised) this.focus.copy(target)
    const cp = Math.cos(this.pitch)
    const fwd = new THREE.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp)
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw))
    // over-the-shoulder offset so the crosshair is not hidden behind the frame
    const portrait = cam.aspect < 1
    const want = this.focus.clone().addScaledVector(fwd, -this.distance * (portrait ? 1.3 : 1)).addScaledVector(right, portrait ? 1.4 : 3.2)
    want.y = Math.max(1.2, want.y)
    want.copy(this.clip(this.focus, want))
    this.pos.lerp(want, this.initialised ? 1 - Math.exp(-20 * dt) : 1)
    this.initialised = true
    cam.position.copy(this.pos)
    const fov = (cam.aspect < 1 ? 74 : 60) + this.fovKick + this.fovSpeed // world.ts sets the same base on resize
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix() }
    if (shake > 0) cam.position.add(new THREE.Vector3((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake))
    cam.lookAt(this.pos.clone().add(fwd))
  }
}
