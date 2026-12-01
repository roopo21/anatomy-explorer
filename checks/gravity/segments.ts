/**
 * The rigid-body model of the performer used by the gravity test: 18 segments, each the convex hull
 * of the skinned vertices that follow it, with segment masses from de Leva (1996, adult male) and
 * joint limits from standard goniometry. Nothing here comes from the solver under test.
 */
import { Vector3 } from 'three'
import { indexOfJoint, joints } from '../../src/motion/joints'
import { armFrame, legFrame } from '../../src/motion/anatomy'

export type Group = 'trunk' | 'head' | 'armL' | 'armR' | 'legL' | 'legR'
export type Seg = {
  name: string
  /** Rig joint whose frame is the segment frame. */
  root: number
  parent: number
  /** Fraction of body mass (de Leva 1996, male; trunk and head split along the rig's joints). */
  mass: number
  group: Group
  type: 'free' | 'ball' | 'hinge'
  /** Largest total rotation from the standing bind pose, radians (ball joints). */
  limit: number
  /** Damping of a relaxed joint, N m s/rad: about critical for the limb hanging from it. */
  damping: number
  /** Hinge axis in the joint's own frame, and its angular range in degrees of the joint angle. */
  hinge?: { axis: Vector3; lo: number; hi: number; bind: number; viaUlna?: number }
}
const J = (name: string) => indexOfJoint[name as keyof typeof indexOfJoint]
const D = 180 / Math.PI
const side = (s: 'left' | 'right', mass: number[]): Seg[] => {
  const n = s === 'left' ? 'L.' : 'R.',
    sg = s === 'left' ? 1 : -1,
    arm = armFrame(sg as 1 | -1),
    leg = legFrame(sg as 1 | -1),
    grp = (k: string) => (k + (s === 'left' ? 'L' : 'R')) as Group
  return [
    {
      name: n + 'arm',
      root: J(s + 'Arm'),
      parent: 3,
      mass: mass[0],
      group: grp('arm'),
      type: 'ball',
      limit: 3.1,
      damping: 1.2,
    },
    {
      name: n + 'forearm',
      root: J(s + 'Forearm'),
      parent: -2,
      mass: mass[1],
      group: grp('arm'),
      type: 'hinge',
      limit: 0,
      damping: 0.8,
      hinge: {
        axis: arm.elbowAxis.clone(),
        lo: -10,
        hi: 155,
        bind: arm.elbow,
        viaUlna: J(s + 'Ulna'),
      },
    },
    {
      name: n + 'hand',
      root: J(s + 'Hand'),
      parent: -2,
      mass: mass[2],
      group: grp('arm'),
      type: 'ball',
      limit: 1.5,
      damping: 0.25,
    },
    {
      name: n + 'thigh',
      root: J(s + 'Thigh'),
      parent: 0,
      mass: mass[3],
      group: grp('leg'),
      type: 'ball',
      limit: 2.9,
      damping: 8,
    },
    {
      name: n + 'shin',
      root: J(s + 'Shin'),
      parent: -2,
      mass: mass[4],
      group: grp('leg'),
      type: 'hinge',
      limit: 0,
      damping: 2.5,
      hinge: { axis: leg.kneeAxis.clone(), lo: -6, hi: 165, bind: 0 },
    },
    {
      name: n + 'foot',
      root: J(s + 'Foot'),
      parent: -2,
      mass: mass[5],
      group: grp('leg'),
      type: 'ball',
      limit: 1.1,
      damping: 1.2,
    },
  ]
}
const make = (): Seg[] => {
  const segs: Seg[] = [
    {
      name: 'pelvis',
      root: 0,
      parent: -1,
      mass: 0.1117,
      group: 'trunk',
      type: 'free',
      limit: 0,
      damping: 0,
    },
    {
      name: 'lumbar',
      root: 1,
      parent: 0,
      mass: 0.1633,
      group: 'trunk',
      type: 'ball',
      limit: 0.7,
      damping: 6,
    },
    {
      name: 'spine',
      root: 2,
      parent: 1,
      mass: 0.0798,
      group: 'trunk',
      type: 'ball',
      limit: 0.7,
      damping: 6,
    },
    {
      name: 'chest',
      root: 3,
      parent: 2,
      mass: 0.0798,
      group: 'trunk',
      type: 'ball',
      limit: 0.7,
      damping: 6,
    },
    {
      name: 'neck',
      root: 4,
      parent: 3,
      mass: 0.012,
      group: 'head',
      type: 'ball',
      limit: 1.0,
      damping: 0.6,
    },
    {
      name: 'head',
      root: 5,
      parent: 4,
      mass: 0.0574,
      group: 'head',
      type: 'ball',
      limit: 0.8,
      damping: 0.6,
    },
  ]
  const l = side('left', [0.0271, 0.0162, 0.0061, 0.1416, 0.0433, 0.0137])
  const r = side('right', [0.0271, 0.0162, 0.0061, 0.1416, 0.0433, 0.0137])
  const all = [...segs, ...l, ...r]
  // Parents by chain: arm <- chest, forearm <- arm, hand <- forearm, thigh <- pelvis, shin <- thigh, foot <- shin.
  const at = (n: string) => all.findIndex((s) => s.name === n)
  for (const p of ['L.', 'R.']) {
    all[at(p + 'forearm')].parent = at(p + 'arm')
    all[at(p + 'hand')].parent = at(p + 'forearm')
    all[at(p + 'shin')].parent = at(p + 'thigh')
    all[at(p + 'foot')].parent = at(p + 'shin')
    all[at(p + 'arm')].parent = at('chest')
  }
  return all
}
export const SEGS: Seg[] = make()
export const segIndex = (name: string) => SEGS.findIndex((s) => s.name === name)
/** Which segment each of the rig's 81 joints belongs to. */
export const segmentOfJoint = joints.map(([name]) => {
  const n = name as string
  if (n === 'pelvis') return segIndex('pelvis')
  if (n === 'lumbar' || n === 'spine' || n === 'chest' || n === 'neck') return segIndex(n)
  if (n === 'head' || n === 'jaw') return segIndex('head')
  if (n.endsWith('Shoulder')) return segIndex('chest')
  const s = n.startsWith('left') ? 'L.' : 'R.',
    rest = n.replace(/^(left|right)/, '')
  if (rest === 'Arm') return segIndex(s + 'arm')
  if (rest === 'Forearm' || rest === 'Ulna') return segIndex(s + 'forearm')
  if (rest === 'Hand' || /^(Thumb|Index|Middle|Ring|Little)/.test(rest)) return segIndex(s + 'hand')
  if (rest === 'Thigh') return segIndex(s + 'thigh')
  if (rest === 'Shin') return segIndex(s + 'shin')
  return segIndex(s + 'foot')
})
export const TOTAL_MASS = 75
export const rad = (d: number) => d / D
