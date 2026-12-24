// One renderer for the session (KB recipe 9), its lights and the post chain. Each sortie's arena and its light live in
// scenery/arena.ts.
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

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
  /** [ART-5] the last pass: contrast, a shadow tint and highlight tint per sortie, vignette, a little grain */
  grade: ShaderPass
  sun: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  fill: THREE.DirectionalLight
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

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 1200)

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
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, shadowTint: { value: new THREE.Color(1, 1, 1) }, hiTint: { value: new THREE.Color(1, 1, 1) }, contrast: { value: 1.08 }, vignette: { value: 0.32 }, time: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 shadowTint; uniform vec3 hiTint; uniform float contrast; uniform float vignette; uniform float time; varying vec2 vUv;
      void main(){
        vec3 c = texture2D(tDiffuse, vUv).rgb;
        float l = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(c * shadowTint, c * hiTint, smoothstep(0.1, 0.8, l));
        c = (c - 0.5) * contrast + 0.5;
        vec2 q = vUv - 0.5;
        c *= 1.0 - vignette * smoothstep(0.25, 0.85, dot(q, q) * 2.2);
        float n = fract(sin(dot(vUv * 913.0 + time, vec2(12.9898, 78.233))) * 43758.5453);
        c += (n - 0.5) * 0.018;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  })
  composer.addPass(grade)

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

  return { renderer, scene, camera, composer, bloom, grade, sun, hemi, fill, resize, render: () => { grade.uniforms.time.value = (grade.uniforms.time.value + 0.37) % 100; composer.render() } }
}

export { buildArena } from './scenery/arena.ts'
