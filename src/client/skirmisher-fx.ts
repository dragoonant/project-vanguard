// [HNG-4, D15] Where the SKIRMISHER's effect pieces sit, in its rig's body frame (tools/rig/rigs.json "skirmisher").
// Measured on the rig_machine --inspect grids of its own model (2026-12-23); see FRAME_FX in vanguard.ts for the axes.
import type { FrameFxShape } from './vanguard.ts'

export const SKIRMISHER_FX: FrameFxShape = {
  url: `${import.meta.env.BASE_URL}models/skirmisher.glb`, height: 6.4, headTop: 0.89,
  muzzle: [-0.33, -0.03, 0.9], // the top of the upright rail rifle
  blade: [0.19, -0.04, 0.42], // the forearm blade beside the gatling
  back: [[-0.17, 0.16, 0.6], [0.02, 0.16, 0.6]],
  tips: [[-0.19, -0.15, 0.98], [0.03, -0.15, 0.98]], // the beam cannon muzzles, leaning forward over the shoulders
  cells: [[-0.25, -0.1, 0.8], [0.1, -0.1, 0.8]], // the shoulder box launchers
  vents: [[-0.13, -0.12, 0.68], [-0.03, -0.12, 0.68]],
  qbBack: [[-0.14, 0.2, 0.66], [0.0, 0.2, 0.66]], qbFront: [[-0.12, -0.1, 0.5], [-0.03, -0.1, 0.5]],
  qbL: [0.2, 0.0, 0.72], qbR: [-0.36, 0.0, 0.72],
  heelL: [0.046, 0.07, 0.07], heelR: [-0.2, 0.07, 0.07],
}
