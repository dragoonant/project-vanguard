// [ART-11] Blob shadows: a soft dark spot on the floor under each foot of the frame, under its body and under every
// Bloom body and the hive. A spot shrinks and fades as its actor rises, so it shows jump height, and it reads where
// the sun's shadow map is coarse (phones) or the actor stands in the sun shadow of a building. One draw call.
import * as THREE from 'three'
import { CONTACT_OFF } from './scenery/contact.ts'

export class Blobs {
  readonly mesh: THREE.InstancedMesh
  private fade: THREE.InstancedBufferAttribute
  private n = 0
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private p = new THREE.Vector3()
  private s = new THREE.Vector3()

  constructor(parent: THREE.Object3D, private cap = 256) {
    const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1)
    this.fade.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aFade', this.fade)
    const mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      fog: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: `attribute float aFade; varying float vF; varying vec2 vP;
        #include <fog_pars_vertex>
        void main(){
          vP = position.xz; vF = aFade;
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `varying float vF; varying vec2 vP;
        #include <fog_pars_fragment>
        void main(){
          float d = length(vP);
          float a = 1.0 - smoothstep(0.1, 1.0, d);
          a = a * a * vF;
          #ifdef USE_FOG
            #ifdef FOG_EXP2
              a *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
            #else
              a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
            #endif
          #endif
          gl_FragColor = vec4(0.0, 0.0, 0.0, a);
        }`,
    })
    this.mesh = new THREE.InstancedMesh(geo, mat, cap)
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 2 // over the floor and its decals, under everything transparent
    this.mesh.count = 0
    this.mesh.name = 'blob-shadows'
    parent.add(this.mesh)
  }

  begin(): void { this.n = 0 }
  private off = CONTACT_OFF

  /**
   * A spot of radius r at (x, z) for an actor whose underside is h metres up: at 0 it is full size, by 14 m it has shrunk
   * to half and nearly faded. `dark` is the alpha at the centre on the ground.
   */
  add(x: number, z: number, r: number, h: number, dark = 0.5, ground = 0): void {
    if (this.off || this.n >= this.cap || r <= 0) return
    const t = Math.min(1, Math.max(0, h) / 14)
    const a = dark * (1 - 0.88 * t)
    if (a < 0.01) return
    const rr = r * (1 - 0.5 * t)
    this.m.compose(this.p.set(x, ground + 0.035, z), this.q, this.s.set(rr, 1, rr))
    this.mesh.setMatrixAt(this.n, this.m)
    this.fade.setX(this.n, a)
    this.n++
  }

  end(): void {
    this.mesh.count = this.n
    this.mesh.instanceMatrix.needsUpdate = true
    this.fade.needsUpdate = true
  }

  /** Test hook: spots drawn this frame, with their radius and alpha. */
  list(): { x: number; z: number; r: number; a: number }[] {
    const out: { x: number; z: number; r: number; a: number }[] = []
    for (let i = 0; i < this.n; i++) {
      this.mesh.getMatrixAt(i, this.m)
      this.m.decompose(this.p, this.q, this.s)
      out.push({ x: this.p.x, z: this.p.z, r: this.s.x, a: this.fade.getX(i) })
    }
    return out
  }
}
