/**
 * Direct measurements on the posed performer, one number per property per frame, that do not
 * depend on the engine: floor gap and penetration by body region, centre of mass against the base
 * of support, planted-contact slide, joint angles against an independent table of ranges, pops and
 * jerk, and a left/right mirror test for one-sided guides.
 */
import { Quaternion, Vector3 } from 'three'
import { measure } from '../../src/motion/anatomy'
import type { MovementRig } from '../../src/motion/movementRig'
import { hull, marginInside } from '../../src/motion/physics/body'
import { lowestHandBone } from '../../src/motion/studio/guides/ground'
import { sampleStudio } from '../../src/motion/studio/sample'
import { scores, type AuthoredId } from '../../src/studio/choreography'
import { clips, type Side } from '../../src/studio/clips'
import { newProject } from '../../src/studio/project'
import type { Skin } from '../../src/motion/physics/analyse'
import { posedVertices } from './engine'
import { SEGS, segIndex } from './segments'
import { marksAt } from './holds'
import { chairSeat } from '../../src/studio/props/chair'

/** Weight-bearing prop surfaces exist from PR #11 on; older branches judge the floor only. */
const propsModule = await import('../../src/motion/physics/props').catch(() => undefined)

/**
 * Ranges of motion in degrees from standard goniometry (AAOS; Norkin and White): the passive end
 * of normal motion with a few degrees for a held stretch. Independent of `LIMITS` in anatomy.ts,
 * which is what `check:form` uses. Keys are suffixes of the `measure` keys.
 */
export const RANGES: Record<string, readonly [number, number]> = {
  'shoulder.elevation': [0, 180],
  'shoulder.rotation': [-90, 95],
  'elbow.flexion': [-5, 152],
  'wrist.extension': [-85, 80],
  'wrist.radial': [-35, 20],
  'hip.flexion': [-25, 140],
  'hip.abduction': [-35, 50],
  'hip.rotation': [-45, 65],
  'knee.flexion': [-5, 158],
  'ankle.plantarflexion': [-38, 55],
  'trunk.flexion': [-45, 90],
  'trunk.rotation': [-45, 45],
  'trunk.lateral': [-40, 40],
  'neck.flexion': [-70, 60],
  'neck.rotation': [-80, 80],
  'neck.lateral': [-45, 45],
}
const TRACKED = [
  'pelvis',
  'chest',
  'head',
  'L.hand',
  'R.hand',
  'L.foot',
  'R.foot',
  'L.forearm',
  'R.forearm',
  'L.shin',
  'R.shin',
]
const TRACK_IDX = TRACKED.map(segIndex)

export type Kin = {
  hz: number
  frames: number
  /** Per frame (30 Hz): lowest point of each segment above the floor, mm. */
  low: Float32Array[]
  /** Worst gap of the lowest body point above the floor while at rest on it, mm; deepest sink, mm. */
  sink: number
  /** Margin of the centre of mass inside the base of support, mm, worst frame at rest (negative: outside). */
  balance: number
  balanceAt: number
  /** Margin of the centre of mass inside the base of support at every 30 Hz frame, mm. */
  margins: number[]
  /** Frames (30 Hz) between beats with the centre of mass more than 30 mm outside the base, the worst margin (mm) and when. */
  motion: {
    bad: number
    frames: number
    worst: number
    at: number
    airborne: number
    airborneAt: number
  }
  slide: { seg: string; mm: number; at: number }[]
  range: { key: string; value: number; lo: number; hi: number; at: number }[]
  pops: { key: string; deg: number; at: number }[]
  jerk: number
  jerkAt: string
  spin: { seg: string; dps: number; at: number }
  mirror: number
  mirrorAt: string
}

/** Skin within this of the floor carries weight: 12 mm, the first-pass allowance for skin over bone (no published source adopted; listed in the PR). */
const CONTACT = 0.012
const FIXED = new Set(['wall', 'door', 'post', 'bar', 'table'])
const q = new Quaternion(),
  tmp = new Vector3()

export function kinematics(
  rig: MovementRig,
  skin: Skin[],
  owner: Uint8Array,
  id: AuthoredId,
  side: Side,
  atRest: (t: number) => boolean,
  travelling: boolean,
): Kin {
  const clip = clips[id],
    project = newProject(),
    hz = 60,
    n = Math.ceil(clip.seconds * hz)
  const score = scores[id],
    seated = score.posture === 'chair' || score.posture === 'figureFour'
  const verts = new Float32Array(skin.reduce((a, s) => a + s.coords.length, 0))
  const nseg = SEGS.length
  const kin: Kin = {
    hz,
    frames: n + 1,
    low: [],
    sink: 0,
    balance: Infinity,
    balanceAt: 0,
    margins: [],
    motion: { bad: 0, frames: 0, worst: Infinity, at: 0, airborne: 0, airborneAt: 0 },
    slide: [],
    range: [],
    pops: [],
    jerk: 0,
    jerkAt: '',
    spin: { seg: '', dps: 0, at: 0 },
    mirror: 0,
    mirrorAt: '',
  }
  const series: Record<string, number[]> = {}
  const track: Vector3[][] = []
  const rot: Quaternion[][] = []
  const counts = new Float64Array(nseg)
  const runs: { start: Vector3; frame: number }[] = SEGS.map(() => ({
    start: new Vector3(NaN, 0, 0),
    frame: -1,
  }))
  const worstSlide = new Map<string, { mm: number; at: number }>()
  const hang = id === 'bar-hang'
  const sumMass = SEGS.reduce((a, s) => a + s.mass, 0)
  for (let f = 0; f <= n; f++) {
    const t = Math.min(clip.seconds, f / hz)
    sampleStudio(rig, id, t, side, project)
    rig.root.updateMatrixWorld(true)
    const m = measure(rig)
    for (const [k, v] of Object.entries(m)) (series[k] ??= []).push(v)
    track.push(TRACK_IDX.map((i) => rig.bones[SEGS[i].root].getWorldPosition(new Vector3())))
    rot.push(TRACK_IDX.map((i) => rig.bones[SEGS[i].root].getWorldQuaternion(new Quaternion())))
    if (f % 2) continue
    posedVertices(rig, skin, verts)
    const low = new Float32Array(nseg).fill(Infinity)
    const mean = SEGS.map(() => new Vector3())
    counts.fill(0)
    const support: [number, number][] = []
    const surface =
      propsModule && score.gear?.length
        ? propsModule.propSurface(id, score.gear, side === 'left' ? 1 : -1)
        : undefined
    const seat = seated ? chairSeat(id, side) : undefined
    const contact = SEGS.map(() => ({ x: 0, z: 0, n: 0 }))
    for (let i = 0; i < owner.length; i++) {
      const s = owner[i],
        y = verts[i * 3 + 1]
      mean[s].x += verts[i * 3]
      mean[s].y += y
      mean[s].z += verts[i * 3 + 2]
      counts[s]++
      if (SEGS[s].name.endsWith('hand')) continue
      if (y < low[s]) low[s] = y
      // A seat or prop carries the part of the body that lies on it, as the floor does.
      const vx = verts[i * 3],
        vz = verts[i * 3 + 2]
      if (
        seat &&
        Math.abs(vx) < seat.width / 2 &&
        Math.abs(vz - seat.z) < seat.depth / 2 &&
        y < seat.top + CONTACT &&
        y > seat.top - 0.1
      )
        support.push([vx, vz])
      const over = surface ? Math.max(0, surface(vx, vz)) : 0
      if (over > 0 && y - over < CONTACT && y - over > -0.05) support.push([vx, vz])
      if (y < CONTACT) {
        support.push([verts[i * 3], verts[i * 3 + 2]])
        contact[s].x += verts[i * 3]
        contact[s].z += verts[i * 3 + 2]
        contact[s].n++
      }
    }
    for (const side of [1, -1] as const) {
      const h = segIndex(side === 1 ? 'L.hand' : 'R.hand'),
        y = lowestHandBone(rig, side)
      low[h] = y
      if (y < CONTACT) {
        const p = rig.bones[SEGS[h].root].getWorldPosition(tmp)
        support.push([p.x, p.z])
        contact[h] = { x: p.x, z: p.z, n: 1 }
      }
    }
    kin.low.push(low.map((v) => v * 1000) as Float32Array)
    const lowest = Math.min(...low)
    if (!hang) kin.sink = Math.max(kin.sink, -lowest * 1000)
    // Centre of mass: segment masses at the mean of the segment's skinned vertices.
    const com = new Vector3()
    SEGS.forEach((s, i) =>
      com.addScaledVector(mean[i].divideScalar(Math.max(1, counts[i])), s.mass / sumMass),
    )
    // Hands on a wall, post, door, bar or table add a point of support where the hand is.
    const marks = marksAt(id, t)
    for (const [mk, hand] of [
      [marks.ga, 'L.hand'],
      [marks.gb, 'R.hand'],
    ] as const)
      if (mk && FIXED.has(mk)) {
        const p = rig.bones[SEGS[segIndex(hand)].root].getWorldPosition(tmp)
        support.push([p.x, p.z])
      }
    if (!hang) {
      // With no contact at all the body is airborne; with some, the centre of mass must be over them.
      const margin = support.length ? marginInside(hull(support), com.x, com.z) * 1000 : -Infinity
      kin.margins.push(margin)
      if (atRest(t)) {
        if (margin < kin.balance) ((kin.balance = margin), (kin.balanceAt = t))
      } else {
        kin.motion.frames++
        if (margin < -30) kin.motion.bad++
        if (margin < kin.motion.worst) ((kin.motion.worst = margin), (kin.motion.at = t))
      }
      if (
        lowest > 0.03 &&
        !['stand', 'chair', 'figureFour', 'bridgeBall'].includes(score.posture)
      ) {
        kin.motion.airborne++
        kin.motion.airborneAt ||= t
      }
    }
    // Planted contact slide: the centroid of what touches the floor must stay put while it touches.
    if (!travelling)
      for (const name of ['L.foot', 'R.foot', 'L.hand', 'R.hand', 'L.shin', 'R.shin']) {
        const i = segIndex(name),
          c = contact[i]
        if (c.n) {
          const p = new Vector3(c.x / c.n, 0, c.z / c.n)
          if (runs[i].frame < 0 || f - runs[i].frame > 4) runs[i].start.copy(p)
          else {
            const d = Math.hypot(p.x - runs[i].start.x, p.z - runs[i].start.z) * 1000
            const w = worstSlide.get(name)
            if (!w || d > w.mm) worstSlide.set(name, { mm: d, at: t })
          }
          runs[i].frame = f
        }
      }
  }
  for (const [seg, v] of worstSlide) kin.slide.push({ seg, mm: v.mm, at: v.at })
  // Joint ranges.
  for (const [key, vals] of Object.entries(series)) {
    const r = RANGES[key.replace(/^[LR]\./, '')]
    if (!r) continue
    let worst = 0,
      at = 0
    vals.forEach((v, f) => {
      const out = v < r[0] ? r[0] - v : v > r[1] ? v - r[1] : 0
      if (out > worst) ((worst = out), (at = f / hz))
    })
    if (worst > 0.5) kin.range.push({ key, value: worst, lo: r[0], hi: r[1], at })
  }
  // Pops: a one-frame step far larger than the steps around it.
  for (const [key, vals] of Object.entries(series)) {
    if (/finger|thumb|index|middle|ring|little|toe|girdle|twist|offAxis/.test(key)) continue
    const steps = vals.slice(1).map((v, i) => Math.abs(v - vals[i]))
    for (let i = 0; i < steps.length; i++) {
      const near = steps
        .slice(Math.max(0, i - 6), i + 7)
        .filter((_, k) => k !== Math.min(i, 6))
        .sort((a, b) => a - b)
      const med = near[near.length >> 1] ?? 0
      if (steps[i] > Math.max(3, 8 * med) && steps[i] < 300)
        kin.pops.push({ key, deg: steps[i], at: (i + 1) / hz })
    }
  }
  // Jerk of the tracked points, and the angular speed of the trunk segments.
  for (let k = 0; k < TRACKED.length; k++) {
    for (let f = 3; f < track.length; f++) {
      const a = track[f][k],
        b = track[f - 1][k],
        c = track[f - 2][k],
        d = track[f - 3][k]
      const j = tmp.copy(a).addScaledVector(b, -3).addScaledVector(c, 3).sub(d).length() * hz ** 3
      if (j > kin.jerk) ((kin.jerk = j), (kin.jerkAt = `${TRACKED[k]} ${(f / hz).toFixed(2)} s`))
    }
    if (['pelvis', 'chest', 'head'].includes(TRACKED[k]))
      for (let f = 1; f < rot.length; f++) {
        const dps = q.copy(rot[f][k]).angleTo(rot[f - 1][k]) * (180 / Math.PI) * hz
        if (dps > kin.spin.dps) kin.spin = { seg: TRACKED[k], dps, at: f / hz }
      }
  }
  // Mirror: the right-hand version of a one-sided guide is the left reflected in the midline.
  if (clip.unilateral && !score.both) {
    const other: Side = side === 'left' ? 'right' : 'left'
    for (const t of clip.phases.map((p) => p[0])) {
      sampleStudio(rig, id, t, side, project)
      rig.root.updateMatrixWorld(true)
      const a = SEGS.map((s) => rig.bones[s.root].getWorldPosition(new Vector3()))
      sampleStudio(rig, id, t, other, project)
      rig.root.updateMatrixWorld(true)
      SEGS.forEach((s, i) => {
        // The counterpart of a left segment is the right one; the trunk is its own.
        const twin = segIndex(s.name.replace(/^([LR])\./, (_, c) => (c === 'L' ? 'R.' : 'L.')))
        const p = rig.bones[SEGS[twin].root].getWorldPosition(tmp)
        const d = Math.hypot(a[i].x + p.x, a[i].y - p.y, a[i].z - p.z) * 1000
        if (d > kin.mirror) ((kin.mirror = d), (kin.mirrorAt = `${s.name} ${t.toFixed(1)} s`))
      })
    }
  }
  return kin
}
