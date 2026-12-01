/**
 * Gravity for the segments a person lets go of.
 *
 * A pose is authored as joint angles, and an authored pose knows nothing about the floor: a straight
 * leg written at "hip flexion 0" hangs in the air if the pelvis behind it is thicker than the calf.
 * Here the angles of every relaxed segment are moved to the state of least potential energy of the
 * whole body resting on the floor, which is where a real body ends up:
 *
 *   energy = height of the centre of mass above the compliant floor (allowing up to `SOFT_SINK`
 *            flattening of weight-bearing soft tissue), plus a weak spring to the authored angle
 *            (muscle tone: the segment is relaxed, not boneless).
 *
 * Segments the pose lists in `held` stay exactly where they were authored. Every joint stays inside
 * `LIMITS`. Deterministic, no external physics engine, runs in milliseconds per beat.
 * See `.claude/skills/gravity-contact/SKILL.md` for why this and not a rigid-body engine.
 */
import type { Pose, Arm, Leg } from '../../studio/choreography/types'
import type { AuthoredId } from '../../studio/choreography'
import type { MovementRig } from '../movementRig'
import { LIMITS, RELAXED_ARM } from '../anatomy'
import { centreOfMass, isHandJoint, witnessJoint, worldWitnesses } from './body'
import { GRAVITY, SOFT_SINK } from './policy'
import { joints } from '../joints'
import { lowestHandBone, sitsOnFloor } from '../studio/guides/ground'
import { scores } from '../../studio/choreography'

type SegmentKey = 'leg' | 'other' | 'a' | 'b' | 'pelvis' | 'spine' | 'neck'
type Dof = {
  group: SegmentKey
  at: number
  lo: number
  hi: number
  k: number
  reach?: number
}
const range = (key: string) => LIMITS[key]
// Tone is the energy per radian² a segment spends to stay where it was written. It is the
// segment's gravity moment (mass fraction times lever arm, in metres, per radian) divided by the
// ~0.45 rad (25 deg) a relaxed limb may drop if nothing stops it.
const LEG_DOFS = (group: 'leg' | 'other', pose: Pose, kneeLo: number): Dof[] => {
  const cur = pose[group] ?? []
  return [
    { group, at: 0, lo: range('hip.flexion')[0], hi: range('hip.flexion')[1], k: 0.05 },
    { group, at: 1, lo: range('hip.abduction')[0], hi: range('hip.abduction')[1] - 2, k: 0.05 },
    { group, at: 4, lo: range('hip.rotation')[0] + 2, hi: range('hip.rotation')[1] - 2, k: 0.04 },
    // A relaxed knee rests a few degrees past straight, as a leg lying on a floor does: the calf
    // bulges below the heel and hamstring, so the shin tips down onto it. Passive knee extension
    // runs to about 5 degrees (AAOS), inside the rig's own range.
    { group, at: 2, lo: Math.min(kneeLo, cur[2] ?? 0), hi: range('knee.flexion')[1], k: 0.03 },
    {
      group,
      at: 3,
      lo: range('ankle.plantarflexion')[0],
      hi: range('ankle.plantarflexion')[1],
      k: 0.015,
    },
    { group, at: 5, lo: range('ankle.eversion')[0], hi: range('ankle.eversion')[1], k: 0.02 },
  ]
}
const ARM_DOFS = (group: 'a' | 'b', pose: Pose): Dof[] => {
  const cur = pose[group] ?? []
  return [
    { group, at: 0, lo: -60, hi: 182, k: 0.008 },
    { group, at: 1, lo: -5, hi: 180, k: 0.008 },
    {
      group,
      at: 5,
      lo: range('shoulder.rotation')[0],
      hi: range('shoulder.rotation')[1],
      k: 0.008,
    },
    // Relaxed elbows rest softly bent rather than hyperextending backward.
    { group, at: 2, lo: Math.min(2, cur[2] ?? 2), hi: range('elbow.flexion')[1], k: 0.008 },
    {
      group,
      at: 3,
      lo: range('forearm.pronation')[0],
      hi: range('forearm.pronation')[1],
      k: 0.006,
    },
  ]
}
const TRUNK_DOFS = (pose: Pose): Dof[] => {
  const p0 = pose.pelvis?.[0] ?? 0,
    s0 = pose.spine?.[0] ?? 0,
    n0 = pose.neck?.[0] ?? 0
  return [
    {
      group: 'pelvis',
      at: 0,
      lo: Math.max(-45, p0 - 15),
      hi: Math.min(45, p0 + 15),
      k: 0.3,
      reach: 12,
    },
    {
      group: 'spine',
      at: 0,
      lo: Math.max(range('trunk.flexion')[0], s0 - 15),
      hi: Math.min(range('trunk.flexion')[1], s0 + 15),
      k: 0.25,
      reach: 12,
    },
    {
      group: 'neck',
      at: 0,
      lo: Math.max(range('neck.flexion')[0], n0 - 18),
      hi: Math.min(range('neck.flexion')[1], n0 + 18),
      k: 0.04,
      reach: 15,
    },
  ]
}
const rad = Math.PI / 180
const armJoints = (limb: 'a' | 'b') =>
  new Set(
    joints.flatMap(([n], i) =>
      n.startsWith(limb === 'a' ? 'left' : 'right') &&
      /Arm|Forearm|Ulna|Hand|Thumb|Index|Middle|Ring|Little|Shoulder/.test(n)
        ? [i]
        : [],
    ),
  )
const buffer = new Float32Array(witnessJoint.length * 3)

type Apply = (r: MovementRig, id: AuthoredId, p: Pose) => void
export type Settled = {
  pose: Pose
  moved: { limb: string; at: number; from: number; to: number }[]
}

/** The pose with its relaxed segments fallen onto what is below them. */
export function settlePose(r: MovementRig, id: AuthoredId, pose: Pose, apply: Apply): Pose {
  return settle(r, id, pose, apply).pose
}
/**
 * What a lying person holds up when the pose does not say: the trunk keeps its curve, a leg that
 * is nearly straight along the floor (hip within -20..25, knee under 25 degrees) rests, an arm
 * that hangs at the side (under 35 degrees of elevation, elbow under 70) rests, and anything
 * lifted or bent further is held. Every other posture holds the whole body, as an upright person
 * does, and settles nothing. A pose that lifts a limb on purpose can still say so in `held`.
 */
export function restingLimbs(pose: Pose, posture: string): NonNullable<Pose['held']> {
  const all = ['trunk', 'leg', 'other', 'a', 'b'] as const
  if (!LYING.has(posture)) return all
  const held: (typeof all)[number][] = ['trunk']
  for (const l of ['leg', 'other'] as const) {
    const hip = pose[l]?.[0] ?? 0,
      knee = pose[l]?.[2] ?? 0
    if (!(hip < 25 && hip > -20 && knee < 25)) held.push(l)
  }
  for (const a of ['a', 'b'] as const) {
    const arm = pose[a] ?? RELAXED_ARM,
      elevation = Math.max(Math.abs(arm[0] ?? 0), Math.abs(arm[1] ?? 0)),
      elbow = arm[2] ?? 0
    if (!(elevation < 35 && elbow < 70)) held.push(a)
  }
  return held
}
const LYING = new Set(['supine', 'prone', 'side'])
export function settle(r: MovementRig, id: AuthoredId, pose: Pose, apply: Apply): Settled {
  // Guides listed in GRAVITY were authored with an unspecified `held` meaning nothing is held; the
  // guides that get gravity from their posture take the pose's own angles instead.
  const held = new Set(pose.held ?? (GRAVITY.has(id) ? [] : restingLimbs(pose, scores[id].posture)))
  // A hand that has a contact is put there by the contact, so that arm is not relaxed.
  for (const [arm, reach] of [
    ['a', pose.ga],
    ['b', pose.gb],
  ] as const)
    if (reach && reach !== 'free') held.add(arm)
  // A knee may rest past straight only in the guides that get gravity from their posture.
  const kneeLo = GRAVITY.has(id) ? 0 : -5
  const dofs: Dof[] = [
    ...(held.has('trunk') ? [] : TRUNK_DOFS(pose)),
    ...(held.has('leg') ? [] : LEG_DOFS('leg', pose, kneeLo)),
    ...(held.has('other') ? [] : LEG_DOFS('other', pose, kneeLo)),
    ...(held.has('a') ? [] : ARM_DOFS('a', pose)),
    ...(held.has('b') ? [] : ARM_DOFS('b', pose)),
  ]
  if (!dofs.length) return { pose, moved: [] }
  const p: Pose = {
    ...pose,
    pelvis: [pose.pelvis?.[0] ?? 0, pose.pelvis?.[1] ?? 0, pose.pelvis?.[2] ?? 0],
    spine: [pose.spine?.[0] ?? 0, pose.spine?.[1] ?? 0, pose.spine?.[2] ?? 0],
    neck: [pose.neck?.[0] ?? 0, pose.neck?.[1] ?? 0, pose.neck?.[2] ?? 0],
    leg: Array.from({ length: 6 }, (_, i) => pose.leg?.[i] ?? 0) as unknown as Leg,
    other: Array.from({ length: 6 }, (_, i) => pose.other?.[i] ?? 0) as unknown as Leg,
    a: RELAXED_ARM.map((v, i) => pose.a?.[i] ?? v) as unknown as Arm,
    b: RELAXED_ARM.map((v, i) => pose.b?.[i] ?? v) as unknown as Arm,
  }
  const list = (g: Dof['group']) => p[g] as unknown as number[]
  const start = dofs.map((d) => list(d.group)[d.at])
  // Held arms and all coarse mitten hand skin witnesses are skipped; relaxed hands are measured via
  // `lowestHandBone` so the real hand bones rest on the floor without sinking.
  const skip = new Set<number>()
  for (let i = 0; i < joints.length; i++) if (isHandJoint(i)) skip.add(i)
  for (const l of ['a', 'b'] as const) if (held.has(l)) for (const i of armJoints(l)) skip.add(i)
  const counts = Uint8Array.from({ length: witnessJoint.length }, (_, k) =>
    skip.has(witnessJoint[k]) ? 0 : 1,
  )
  // Floor-sitting postures rest on the pelvis and thighs; feet and shins cannot push the sit bones
  // off the floor (they stop at seat level).
  const seated = sitsOnFloor(scores[id].posture)
  const isSeat = Uint8Array.from({ length: witnessJoint.length }, (_, k) => {
    const j = witnessJoint[k]
    return j === 0 || j === 1 || j === 12 || j === 15 ? 1 : 0
  })
  // Soft-contact tissue compliance: weight-bearing skin witnesses compress slightly up to SOFT_SINK
  // before the floor stops them, so a single 1-2 mm bump does not prop an adjacent segment up.
  const energy = () => {
    apply(r, id, p)
    r.root.updateMatrixWorld(true)
    const w = worldWitnesses(r, buffer)
    let low = Infinity,
      seatLow = Infinity
    for (let k = 0; k < counts.length; k++) {
      if (!counts[k]) continue
      const y = w[k * 3 + 1]
      if (y < low) low = y
      if (seated && isSeat[k] && y < seatLow) seatLow = y
    }
    if (!held.has('a')) low = Math.min(low, lowestHandBone(r, 1))
    if (!held.has('b')) low = Math.min(low, lowestHandBone(r, -1))
    const base = seated ? seatLow : low
    // Evaluate soft-floor plane at base + s for s in [0, SOFT_SINK]: tissue compression resists by
    // quadratic stiffness, and in a sit any point dipping below the seat gets a strong floor barrier.
    const comY = centreOfMass(r).y
    let floorE = Infinity
    for (let s = 0; s <= SOFT_SINK + 1e-6; s += 0.001) {
      const floor = base + s
      let pen = 0
      for (let k = 0; k < counts.length; k++) {
        if (!counts[k]) continue
        const d = floor - w[k * 3 + 1]
        if (d > 0) pen += d * d
      }
      const belowSeat = seated && low < seatLow ? (seatLow - low) * 50 : 0
      const e = comY - floor + 20 * pen + belowSeat
      if (e < floorE) floorE = e
    }
    let tone = 0
    dofs.forEach((d, n) => {
      const delta = (list(d.group)[d.at] - start[n]) * rad
      tone += 0.5 * d.k * delta * delta
    })
    return floorE + tone
  }
  let best = energy()
  const groups: Dof[][] = []
  const of = (g: SegmentKey, at: number) => dofs.filter((d) => d.group === g && d.at === at)
  if (!held.has('trunk')) {
    for (const g of ['pelvis', 'spine', 'neck'] as const) groups.push(of(g, 0))
  }
  for (const l of ['leg', 'other'] as const) {
    const straight = Math.abs(pose[l]?.[2] ?? 0) < 25
    for (const g of straight ? [[0, 1], [0, 2], [4], [2], [3, 5]] : [[0, 1], [4], [2], [3, 5]])
      groups.push(g.flatMap((at) => of(l, at)))
  }
  for (const l of ['a', 'b'] as const) {
    for (const g of [[0, 1], [5], [2], [3]]) groups.push(g.flatMap((at) => of(l, at)))
  }
  const scan = (group: Dof[]) => {
    if (!group.length) return 0
    const v = group.map((d) => list(d.group)),
      here = group.map((d, i) => v[i][d.at]),
      winner = [...here]
    const trial = (angles: number[]) => {
      group.forEach((d, i) => (v[i][d.at] = Math.min(d.hi, Math.max(d.lo, angles[i]))))
      const e = energy()
      if (e < best - 1e-9) {
        best = e
        group.forEach((d, i) => (winner[i] = v[i][d.at]))
      }
    }
    const maxR = group[0].reach ?? 30
    for (const [reach, step] of group.length === 2
      ? [
          [maxR, 6],
          [6, 1.5],
          [1.5, 0.5],
        ]
      : [
          [maxR, 2],
          [2, 0.25],
        ]) {
      const centre = [...winner]
      for (let o = -reach; o <= reach + 1e-9; o += step)
        if (group.length === 1) trial([centre[0] + o])
        else
          for (let q = -reach; q <= reach + 1e-9; q += step) trial([centre[0] + o, centre[1] + q])
    }
    group.forEach((d, i) => (v[i][d.at] = winner[i]))
    return Math.max(...group.map((_, i) => Math.abs(winner[i] - here[i])))
  }
  for (let sweep = 0; sweep < 3; sweep++) {
    let change = 0
    for (const g of groups) change = Math.max(change, scan(g))
    if (change < 0.3) break
  }
  energy()
  return {
    pose: {
      ...pose,
      pelvis: held.has('trunk') ? pose.pelvis : p.pelvis,
      spine: held.has('trunk') ? pose.spine : p.spine,
      neck: held.has('trunk') ? pose.neck : p.neck,
      leg: held.has('leg') ? pose.leg : p.leg,
      other: held.has('other') ? pose.other : p.other,
      a: held.has('a') ? pose.a : p.a,
      b: held.has('b') ? pose.b : p.b,
    },
    moved: dofs.map((d, n) => ({
      limb: d.group,
      at: d.at,
      from: start[n],
      to: list(d.group)[d.at],
    })),
  }
}
