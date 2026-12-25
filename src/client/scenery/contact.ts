// [ART-10] Contact shadows where the scenery meets the floor, baked once per arena. The solid pieces are drawn twice,
// orthographic: from below, keeping the lowest surface over each spot, and from above, keeping the highest. A spot whose
// lowest surface is under about 3.5 m is "standing on the floor" (this catches thin walls, closed boxes and low
// overhangs, which a top-down footprint alone misses); taller things weigh more. That footprint is blurred twice (a tight
// band and a wide falloff), and the result shades the floor through its material: no draw call, one texture read.
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export interface ContactMap {
  texture: THREE.Texture
  /** world x, z of the map's centre */
  centre: THREE.Vector2
  /** metres the map spans on each side */
  size: number
}

/** `?contactmap` paints the raw shade map on the floor (red), for checking a bake. */
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('contactmap')
/** `?nocontact` turns contact and blob shadows off, for before-and-after comparisons. */
export const CONTACT_OFF = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nocontact')

const QUAD_VS = 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }'

/** Bake the floor shade of these footprints over a size x size square around centre. Null when there is nothing to shade. */
export function bakeContact(renderer: THREE.WebGLRenderer, geos: THREE.BufferGeometry[], centre: THREE.Vector2, size: number, N = 1024, strength = 0.85): ContactMap | null {
  if (!geos.length) return null
  const geo = mergeGeometries(geos, false)
  for (const g of geos) g.dispose()
  geos.length = 0
  if (!geo) return null
  const rt = () => new THREE.WebGLRenderTarget(N, N, { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false })
  const foot = rt(), tmp = rt(), narrow = rt(), wide = rt(), out = rt()

  const prevTarget = renderer.getRenderTarget()
  const prevClear = renderer.getClearColor(new THREE.Color())
  const prevAlpha = renderer.getClearAlpha()
  const prevAuto = renderer.autoClear
  const prevShadow = renderer.shadowMap.autoUpdate
  renderer.autoClear = true
  renderer.shadowMap.autoUpdate = false
  renderer.setClearColor(0x000000, 1)

  // 1. the lowest surface from below and the highest from above, as 1 - y/8 and y/8 under MAX blending
  const scene = new THREE.Scene()
  const heightMat = (fromBelow: boolean) => new THREE.ShaderMaterial({
    vertexShader: 'varying float vY; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vY = w.y; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying float vY; void main(){ float h = clamp(vY / 8.0, 0.0, 1.0); gl_FragColor = vec4(${fromBelow ? '1.0 - h' : 'h'}, 0.0, 0.0, 1.0); }`,
    side: THREE.DoubleSide, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  })
  const below = heightMat(true), above = heightMat(false)
  const mesh = new THREE.Mesh(geo, below)
  mesh.frustumCulled = false
  scene.add(mesh)
  const h = size / 2
  const cam = new THREE.OrthographicCamera(-h, h, h, -h, 1, 600)
  const low = rt(), top = rt()
  cam.position.set(centre.x, -300, centre.y) // from below, image up is +z (flipped back in the footprint pass)
  cam.up.set(0, 0, 1)
  cam.lookAt(centre.x, 0, centre.y)
  renderer.setRenderTarget(low)
  renderer.render(scene, cam)
  mesh.material = above
  cam.position.set(centre.x, 300, centre.y) // from above, image right is +x and image up is -z
  cam.up.set(0, 0, -1)
  cam.lookAt(centre.x, 0, centre.y)
  renderer.setRenderTarget(top)
  renderer.render(scene, cam)

  // 2. separable gaussian blurs and the combine, on one full-screen triangle pair
  const quadScene = new THREE.Scene()
  const quadCam = new THREE.Camera()
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2))
  quad.frustumCulled = false
  quadScene.add(quad)
  const blur = new THREE.ShaderMaterial({
    uniforms: { src: { value: null }, dir: { value: new THREE.Vector2() } },
    vertexShader: QUAD_VS,
    fragmentShader: `uniform sampler2D src; uniform vec2 dir; varying vec2 vUv;
      void main(){
        float s = 0.0, wsum = 0.0;
        for (int i = -6; i <= 6; i++) { float x = float(i) * 0.5; float w = exp(-0.5 * x * x); s += texture2D(src, vUv + dir * float(i)).r * w; wsum += w; }
        gl_FragColor = vec4(s / wsum, 0.0, 0.0, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  })
  const pass = (src: THREE.WebGLRenderTarget, dst: THREE.WebGLRenderTarget, dx: number, dy: number) => {
    quad.material = blur
    blur.uniforms.src.value = src.texture
    blur.uniforms.dir.value.set(dx, dy)
    renderer.setRenderTarget(dst)
    renderer.render(quadScene, quadCam)
  }
  const footMat = new THREE.ShaderMaterial({
    uniforms: { low: { value: low.texture }, top: { value: top.texture } },
    vertexShader: QUAD_VS,
    fragmentShader: `uniform sampler2D low; uniform sampler2D top; varying vec2 vUv;
      void main(){
        float minY = (1.0 - texture2D(low, vec2(vUv.x, 1.0 - vUv.y)).r) * 8.0;
        float topY = texture2D(top, vUv).r * 8.0;
        float f = (1.0 - smoothstep(0.4, 3.6, minY)) * clamp(0.4 + topY / 5.0, 0.4, 1.0);
        gl_FragColor = vec4(f, 0.0, 0.0, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  })
  quad.material = footMat
  renderer.setRenderTarget(foot)
  renderer.render(quadScene, quadCam)
  const pxPerM = N / size
  const tap = (sigmaM: number) => (sigmaM * pxPerM * 0.5) / N // texel step between taps: 13 taps span +-3 sigma
  pass(foot, tmp, tap(0.45), 0); pass(tmp, narrow, 0, tap(0.45))
  pass(foot, tmp, tap(3.0), 0); pass(tmp, wide, 0, tap(3.0))
  const combine = new THREE.ShaderMaterial({
    uniforms: { a: { value: narrow.texture }, b: { value: wide.texture }, k: { value: strength } },
    vertexShader: QUAD_VS,
    fragmentShader: 'uniform sampler2D a; uniform sampler2D b; uniform float k; varying vec2 vUv; void main(){ float v = k * min(1.0, 0.6 * texture2D(a, vUv).r + 1.05 * texture2D(b, vUv).r); gl_FragColor = vec4(v, 0.0, 0.0, 1.0); }',
    depthTest: false, depthWrite: false,
  })
  quad.material = combine
  renderer.setRenderTarget(out)
  renderer.render(quadScene, quadCam)

  renderer.setRenderTarget(prevTarget)
  renderer.setClearColor(prevClear, prevAlpha)
  renderer.autoClear = prevAuto
  renderer.shadowMap.autoUpdate = prevShadow
  for (const t of [low, top, foot, tmp, narrow, wide]) t.dispose()
  geo.dispose(); blur.dispose(); combine.dispose(); footMat.dispose(); below.dispose(); above.dispose(); quad.geometry.dispose()
  return { texture: out.texture, centre: centre.clone(), size }
}

/**
 * Shade a floor material with a contact map: darkens the diffuse colour of up-facing surfaces near y = 0 inside the
 * map. Chains any onBeforeCompile the material already has.
 */
export function shadeFloor(mat: THREE.Material, map: ContactMap | null): void {
  if (!map || CONTACT_OFF) return
  const prev = mat.onBeforeCompile
  const prevKey = mat.customProgramCacheKey.bind(mat)
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r)
    sh.uniforms.contactMap = { value: map.texture }
    sh.uniforms.contactC = { value: map.centre }
    sh.uniforms.contactS = { value: map.size }
    sh.vertexShader = 'varying vec3 vCW;\nvarying float vCN;\n' + sh.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvCW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvCN = normalize(mat3(modelMatrix) * objectNormal).y;')
    sh.fragmentShader = 'uniform sampler2D contactMap;\nuniform vec2 contactC;\nuniform float contactS;\nvarying vec3 vCW;\nvarying float vCN;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec2 cuv = vec2((vCW.x - contactC.x) / contactS + 0.5, 0.5 - (vCW.z - contactC.y) / contactS);
      vec2 cIn = step(vec2(0.0), cuv) * step(cuv, vec2(1.0));
      float floorish = smoothstep(0.5, 0.85, vCN) * (1.0 - smoothstep(0.12, 0.45, vCW.y));
      float contactShade = texture2D(contactMap, clamp(cuv, 0.0, 1.0)).r * cIn.x * cIn.y * floorish;
      ${DEBUG ? 'diffuseColor.rgb = vec3(contactShade, 0.15, 0.0);' : 'diffuseColor.rgb *= 1.0 - contactShade;'}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n      totalEmissiveRadiance *= 1.0 - 0.75 * contactShade;')
  }
  mat.customProgramCacheKey = () => `${prevKey()}|contact`
  mat.needsUpdate = true
}
