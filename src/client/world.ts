// One renderer for the session (KB recipe 9), the post chain and the M1 arena: a ruined colony cargo yard under a
// dusk sky, overgrown by the Bloom. Everything is procedural until the art milestone.
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { MissionData } from '../engine/types.ts'

export const COLORS = {
  slate: 0x5d6b7a,
  slateDark: 0x46525e,
  ivory: 0xd8d2bf,
  amber: 0xc8862c,
  glowAmber: 0xffb347,
  gunmetal: 0x3a3f45,
  bloomCyan: 0x5ff3e0,
  chitin: 0xc9c2b4,
  iron: 0x23262b,
}

export interface World {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  composer: EffectComposer
  bloom: UnrealBloomPass
  sun: THREE.DirectionalLight
  resize(): void
  render(): void
}

export function createWorld(canvas: HTMLCanvasElement): World {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  const phone = window.matchMedia?.('(pointer: coarse)').matches ?? false
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, phone ? 1.5 : 2)) // a cap protects phone frame rate
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12

  const scene = new THREE.Scene()
  const fogColor = new THREE.Color(0x2a2730)
  scene.fog = new THREE.Fog(fogColor, 60, 230)
  scene.background = fogColor

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 600)

  // a neutral environment map so painted metal reads as metal instead of black
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.45
  const hemi = new THREE.HemisphereLight(0xa8b4d0, 0x3a2a1c, 1.5)
  scene.add(hemi)
  const fill = new THREE.DirectionalLight(0x9fb4d8, 0.9)
  fill.position.set(70, 40, 60)
  scene.add(fill)
  const sun = new THREE.DirectionalLight(0xffc98a, 2.6)
  sun.position.set(-60, 80, -40)
  sun.castShadow = true
  sun.shadow.mapSize.set(phone ? 1024 : 2048, phone ? 1024 : 2048)
  const sc = sun.shadow.camera
  sc.left = -85; sc.right = 85; sc.top = 85; sc.bottom = -85; sc.near = 10; sc.far = 260
  sun.shadow.bias = -0.0004
  scene.add(sun)
  scene.add(sun.target)

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.55, 0.5, 0.82)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  const resize = () => {
    const w = window.innerWidth
    const h = window.innerHeight
    renderer.setSize(w, h, false)
    composer.setSize(w, h)
    camera.aspect = w / h
    camera.fov = w / h < 1 ? 74 : 60 // a portrait phone needs a wider view to see past the frame
    camera.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize)

  return { renderer, scene, camera, composer, bloom, sun, resize, render: () => composer.render() }
}

/** Concrete slab texture for the yard floor, drawn on a canvas. */
function slabTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#4a4744'
  g.fillRect(0, 0, 512, 512)
  // grime noise
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 2600; i++) {
    const v = 50 + rnd() * 40
    g.fillStyle = `rgba(${v},${v - 3},${v - 6},${0.25 + rnd() * 0.3})`
    const s = 2 + rnd() * 10
    g.fillRect(rnd() * 512, rnd() * 512, s, s)
  }
  // slab seams
  g.strokeStyle = 'rgba(20,18,16,0.85)'
  g.lineWidth = 4
  for (let i = 0; i <= 4; i++) {
    g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 512); g.stroke()
    g.beginPath(); g.moveTo(0, i * 128); g.lineTo(512, i * 128); g.stroke()
  }
  // faded yard markings
  g.strokeStyle = 'rgba(200,134,44,0.35)'
  g.lineWidth = 10
  g.setLineDash([36, 26])
  g.beginPath(); g.moveTo(0, 64); g.lineTo(512, 64); g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(14, 14)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function skyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(500, 32, 16)
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {},
    vertexShader: 'varying vec3 vp; void main(){ vp = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vp;
      void main(){
        float h = normalize(vp).y;
        vec3 low = vec3(0.55,0.30,0.20);
        vec3 mid = vec3(0.17,0.15,0.20);
        vec3 top = vec3(0.04,0.05,0.09);
        vec3 c = mix(low, mid, smoothstep(-0.02, 0.18, h));
        c = mix(c, top, smoothstep(0.18, 0.7, h));
        // a pale ringed gas giant low in the sky
        vec3 d = normalize(vp);
        vec3 pd = normalize(vec3(0.55, 0.22, 0.8));
        float a = acos(clamp(dot(d, pd), -1.0, 1.0));
        float planet = smoothstep(0.11, 0.105, a);
        c = mix(c, vec3(0.62,0.52,0.44) * (0.6 + 0.4 * dot(d, normalize(vec3(-0.6,0.8,-0.4)))), planet * 0.85);
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
  const m = new THREE.Mesh(geo, mat)
  m.renderOrder = -1
  return m
}

/** A ruined cargo tower: stacked offset blocks with Bloom growth climbing it. */
function tower(r: number, h: number, seed: number): THREE.Group {
  const g = new THREE.Group()
  let s = seed
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280)
  const concrete = new THREE.MeshStandardMaterial({ color: 0x6b6660, roughness: 0.95, metalness: 0.05 })
  const rust = new THREE.MeshStandardMaterial({ color: 0x5a3b2a, roughness: 0.8, metalness: 0.4 })
  const base = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.08, h * 0.55, 10), concrete)
  base.position.y = h * 0.275
  g.add(base)
  let y = h * 0.55
  while (y < h) {
    const bh = 2 + rnd() * 3.5
    const w = r * (1.2 + rnd() * 0.5)
    const block = new THREE.Mesh(new THREE.BoxGeometry(w, bh, w * (0.7 + rnd() * 0.4)), rnd() > 0.5 ? rust : concrete)
    block.position.set((rnd() - 0.5) * r * 0.4, y + bh / 2, (rnd() - 0.5) * r * 0.4)
    block.rotation.y = rnd() * Math.PI
    block.rotation.z = (rnd() - 0.5) * 0.12
    g.add(block)
    y += bh
  }
  // Bloom growth: pearl chitin lumps at the foot with a cyan core
  const chitin = new THREE.MeshStandardMaterial({ color: 0x9c968a, roughness: 0.5, metalness: 0.1 })
  for (let i = 0; i < 7; i++) {
    const a = rnd() * Math.PI * 2
    const lump = new THREE.Mesh(new THREE.SphereGeometry(0.8 + rnd() * 1.4, 10, 8), chitin)
    lump.scale.y = 0.6 + rnd() * 1.2
    lump.position.set(Math.cos(a) * r, rnd() * h * 0.4, Math.sin(a) * r)
    g.add(lump)
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true } })
  return g
}

/** A hive vent: a ring of chitin ribs around a glowing cyan mouth. */
function vent(): THREE.Group {
  const g = new THREE.Group()
  const chitin = new THREE.MeshStandardMaterial({ color: COLORS.chitin, roughness: 0.3, metalness: 0.15 })
  const iron = new THREE.MeshStandardMaterial({ color: COLORS.iron, roughness: 0.6, metalness: 0.6 })
  const mouth = new THREE.Mesh(
    new THREE.CircleGeometry(4.2, 24),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(COLORS.bloomCyan).multiplyScalar(1.6), fog: false }),
  )
  mouth.rotation.x = -Math.PI / 2
  mouth.position.y = 0.08
  g.add(mouth)
  const rim = new THREE.Mesh(new THREE.TorusGeometry(4.6, 1.1, 10, 28), iron)
  rim.rotation.x = Math.PI / 2
  rim.position.y = 0.3
  g.add(rim)
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2
    const rib = new THREE.Mesh(new THREE.ConeGeometry(0.55, 5 + (i % 3) * 1.5, 6), chitin)
    rib.position.set(Math.cos(a) * 5, 2, Math.sin(a) * 5)
    rib.lookAt(0, 9, 0)
    rib.rotateX(Math.PI / 2)
    g.add(rib)
  }
  const light = new THREE.PointLight(COLORS.bloomCyan, 30, 26, 2)
  light.position.y = 2
  g.add(light)
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh && o !== mouth) { o.castShadow = true; o.receiveShadow = true } })
  return g
}

/** Builds the arena for a mission into the scene and returns its root. */
export function buildArena(scene: THREE.Scene, mission: MissionData): THREE.Group {
  const root = new THREE.Group()
  root.add(skyDome())
  const R = mission.arena.radius

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(R + 120, 96),
    new THREE.MeshStandardMaterial({ map: slabTexture(), roughness: 0.92, metalness: 0.05 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  root.add(floor)

  // Boundary: a ring of toppled cargo containers and barrier blocks just outside the arena edge.
  const colors = [0x6d3b2a, 0x3d4a52, 0x7b6a43, 0x4e3f36]
  const box = new THREE.BoxGeometry(1, 1, 1)
  const mats = colors.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, metalness: 0.35 }))
  const n = 46
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (i % 2) * 0.03
    const rr = R + 4 + (i % 3) * 2.5
    const c = new THREE.Mesh(box, mats[i % mats.length])
    const tall = i % 5 === 0
    c.scale.set(12, tall ? 8 : 5.2, 5)
    c.position.set(Math.cos(a) * rr, (tall ? 8 : 5.2) / 2, Math.sin(a) * rr)
    c.rotation.y = -a + Math.PI / 2 + ((i * 37) % 11) * 0.02
    if (i % 4 === 1) { c.rotation.z = 0.25; c.position.y += 0.6 }
    c.castShadow = true
    c.receiveShadow = true
    root.add(c)
    if (i % 3 === 0) {
      const top = new THREE.Mesh(box, mats[(i + 1) % mats.length])
      top.scale.set(12, 5.2, 5)
      top.position.set(c.position.x, c.position.y + (tall ? 4 : 2.6) + 2.6, c.position.z)
      top.rotation.y = c.rotation.y + 0.2
      top.castShadow = true
      root.add(top)
    }
  }
  // Far skyline: ruined colony blocks in silhouette
  const far = new THREE.MeshStandardMaterial({ color: 0x1c1b22, roughness: 1 })
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2
    const h = 20 + ((i * 53) % 7) * 9
    const b = new THREE.Mesh(box, far)
    b.scale.set(14 + (i % 4) * 6, h, 14)
    const rr = R + 70 + (i % 5) * 12
    b.position.set(Math.cos(a) * rr, h / 2, Math.sin(a) * rr)
    b.rotation.y = a
    root.add(b)
  }

  mission.arena.pillars.forEach((p, i) => {
    const t = tower(p.r, p.h, 11 + i * 17)
    t.position.set(p.x, 0, p.z)
    root.add(t)
  })
  for (const v of mission.arena.vents) {
    const m = vent()
    m.position.set(v.x, 0, v.z)
    root.add(m)
  }
  scene.add(root)
  return root
}
