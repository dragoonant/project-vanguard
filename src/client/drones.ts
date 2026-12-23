// The two drones (spec DRN-2): drawn at fixed offsets above the frame's shoulders, not targetable, posed from the
// engine's Drone list. Pike is a slim gunmetal dart with a cold cyan eye that turns toward what it shoots;
// Aegis is a six-sided ivory plate whose rim lights while its shield is up.
import * as THREE from 'three'
import type { Drone, Frame, GameState } from '../engine/types.ts'
import { COLORS } from './world.ts'

interface DroneView { kind: Drone['kind']; group: THREE.Group; eye: THREE.MeshStandardMaterial; side: number; yaw: number }

const gun = new THREE.MeshStandardMaterial({ color: COLORS.gunmetal, roughness: 0.45, metalness: 0.75 })
const ivory = new THREE.MeshStandardMaterial({ color: COLORS.ivory, roughness: 0.7, metalness: 0.2 })
const slate = new THREE.MeshStandardMaterial({ color: COLORS.slate, roughness: 0.62, metalness: 0.45 })

function makePike(): DroneView {
  const group = new THREE.Group()
  const eye = new THREE.MeshStandardMaterial({ color: 0x062a26, emissive: new THREE.Color(0x9ff6ff), emissiveIntensity: 2, roughness: 0.3 })
  const body = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.7, 6).rotateX(Math.PI / 2), gun)
  body.castShadow = true
  group.add(body)
  for (const s of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.4), slate)
    fin.position.set(s * 0.4, 0, -0.45)
    fin.rotation.y = s * 0.35
    group.add(fin)
  }
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), eye)
  lens.position.set(0, 0.12, 0.55)
  group.add(lens)
  return { kind: 'pike', group, eye, side: 1, yaw: 0 }
}

function makeAegis(): DroneView {
  const group = new THREE.Group()
  const eye = new THREE.MeshStandardMaterial({ color: 0x062a26, emissive: new THREE.Color(0x9ff6ff), emissiveIntensity: 2, roughness: 0.3 })
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.14, 6).rotateX(Math.PI / 2), ivory)
  plate.castShadow = true
  group.add(plate)
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.05, 4, 6).rotateZ(Math.PI / 6), eye)
  rim.position.z = 0.08
  group.add(rim)
  const hub = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.4), gun)
  hub.position.z = -0.18
  group.add(hub)
  return { kind: 'aegis', group, eye, side: -1, yaw: 0 }
}

export class DroneViews {
  private views: DroneView[] = []
  constructor(private parent: THREE.Object3D) {}

  sync(s: GameState, dt: number, time: number): void {
    const kinds = s.drones.map((d) => d.kind).join(',')
    if (kinds !== this.views.map((v) => v.kind).join(',')) {
      for (const v of this.views) this.parent.remove(v.group)
      this.views = s.drones.map((d, i) => {
        const v = d.kind === 'pike' ? makePike() : makeAegis()
        v.side = i === 0 ? 1 : -1 // first slot over the left shoulder (+x), second over the right
        this.parent.add(v.group)
        return v
      })
    }
    const f: Frame = s.frame
    const fx = Math.sin(f.yaw), fz = Math.cos(f.yaw)
    const rx = -Math.cos(f.yaw), rz = Math.sin(f.yaw)
    this.views.forEach((v, i) => {
      const d = s.drones[i]
      const bob = Math.sin(time * 2.2 + i * 1.7) * 0.25
      // above and a little behind the shoulder; the side is screen-left for +1
      const side = -v.side * 3.1
      const want = new THREE.Vector3(f.pos.x + rx * side - fx * 1.2, f.pos.y + 7.4 + bob, f.pos.z + rz * side - fz * 1.2)
      if (v.group.position.lengthSq() === 0) v.group.position.copy(want)
      v.group.position.lerp(want, 1 - Math.exp(-9 * dt))
      // Pike looks at the lock target (or ahead); Aegis faces where the frame faces
      let yaw = f.yaw
      if (d.kind === 'pike' && f.lockId !== null) {
        const t = s.enemies.find((e) => e.id === f.lockId)
        if (t) yaw = Math.atan2(t.pos.x - v.group.position.x, t.pos.z - v.group.position.z)
      }
      v.yaw += Math.atan2(Math.sin(yaw - v.yaw), Math.cos(yaw - v.yaw)) * (1 - Math.exp(-8 * dt))
      v.group.rotation.set(0, v.yaw, Math.sin(time * 1.3 + i) * 0.08)
      const ready = d.cd <= 0
      v.eye.emissiveIntensity = d.kind === 'aegis' ? (ready ? 2.2 + Math.sin(time * 4) * 0.4 : 0.15) : ready ? 2.6 : 0.8
    })
  }

  clear(): void {
    for (const v of this.views) this.parent.remove(v.group)
    this.views = []
  }
}
