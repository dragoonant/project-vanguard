// [CMP-6] The carrier's hangar bay: the frame stands on a lit rack while the hub panels show. Built once, far from
// every arena, and shown only on the hub screen (the arena is hidden then).
import * as THREE from 'three'

export const HANGAR_POS = { x: 0, z: 600 }

export function buildHangar(scene: THREE.Scene): THREE.Group {
  const root = new THREE.Group()
  root.position.set(HANGAR_POS.x, 0, HANGAR_POS.z)
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.62, metalness: 0.75 })
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.8, metalness: 0.5 })
  const amber = new THREE.MeshStandardMaterial({ color: 0x1a1006, emissive: new THREE.Color(0xffb347), emissiveIntensity: 1.6 })
  const cyan = new THREE.MeshStandardMaterial({ color: 0x041414, emissive: new THREE.Color(0x5ff3e0), emissiveIntensity: 1.4 })

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), steel)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  root.add(floor)
  for (let i = -3; i <= 3; i++) { // deck lines
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 60), amber)
    line.rotation.x = -Math.PI / 2
    line.position.set(i * 6, 0.01, 0)
    root.add(line)
  }
  // the rack: a raised platform with a ring of light
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, 0.04, 40), dark) // flush with the deck: the frame stands at y 0 (a raised frame reads as airborne)
  pad.position.y = 0.02
  pad.receiveShadow = true
  root.add(pad)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(4.3, 0.06, 6, 64), cyan)
  ring.rotation.x = Math.PI / 2
  ring.position.y = 0.05
  root.add(ring)
  // back wall: ribbed panels, a bay number strip, gantry arms
  for (let i = -5; i <= 5; i++) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(5.6, 22, 0.8), i % 2 ? steel : dark)
    panel.position.set(i * 5.8, 11, -14)
    root.add(panel)
  }
  const strip = new THREE.Mesh(new THREE.BoxGeometry(30, 0.4, 0.2), amber)
  strip.position.set(0, 14.5, -13.4)
  root.add(strip)
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(1, 16, 1), steel)
    post.position.set(side * 7, 8, -6)
    const arm = new THREE.Mesh(new THREE.BoxGeometry(5, 0.7, 0.9), steel)
    arm.position.set(side * 4.6, 9.5, -6)
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 2.4), amber)
    lamp.position.set(side * 7, 15.8, -2)
    root.add(post, arm, lamp)
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.8, 22, 30), dark)
    wall.position.set(side * 26, 11, 0)
    root.add(wall)
  }
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), dark)
  ceiling.rotation.x = Math.PI / 2
  ceiling.position.y = 22
  root.add(ceiling)
  // light: a key spot on the rack, warm fill from the deck lamps, a cold rim from behind
  const key = new THREE.SpotLight(0xfff1dc, 260, 60, Math.PI / 6, 0.6, 1.6)
  key.position.set(6, 18, 10)
  key.target.position.set(0, 3, 0)
  key.castShadow = true
  root.add(key, key.target)
  const fill = new THREE.PointLight(0xffb347, 40, 40, 1.6)
  fill.position.set(-8, 4, 6)
  const rim = new THREE.PointLight(0x5ff3e0, 50, 40, 1.6)
  rim.position.set(0, 10, -10)
  root.add(fill, rim)
  root.visible = false
  scene.add(root)
  return root
}
