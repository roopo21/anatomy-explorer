import { scores, type AuthoredId } from '../../../studio/choreography'
import type { Reach } from '../../../studio/choreography/types'
import { fixturePoint, markOf } from './contacts'
import { Quaternion, Vector3 } from 'three'
import { armFrame, handShape, measure, reachPalm, limb, type Side } from '../../anatomy'
import type { MovementRig } from '../../movementRig'
import {
  anglesOf,
  applyAngles,
  capsuleSurface,
  closeFingers,
  cylinder,
  fingerCapsules,
  halfSpace,
  placeThumb,
  union,
  type HandAngles,
} from '../../hands/fit'
import { gripPoint, palmPad, worldGrip } from '../anchors'
import { limbFrames } from '../../limbFrames'
import { onFloor } from '../../../studio/choreography/types'

/**
 * Close each phalanx onto a cylindrical handle using the shared Hand Lab closure and thumb
 * opposition solvers (`src/motion/hands/fit.ts`), keeping PIP-DIP coupling and avoiding handle
 * penetration.
 */
function wrapHandle(
  r: MovementRig,
  s: Side,
  start: Vector3,
  line: Vector3,
  radius: number,
  thumb = true,
) {
  const axis = line.clone().normalize()
  const surface = cylinder(start, axis, radius)
  const a: HandAngles = {
    mcp: [8, 10, 12, 14],
    pip: [10, 12, 14, 16],
    dip: [5, 6, 8, 8],
    fan: [1.5, 0, -1.5, -3],
    thumb: [28, 34, 24, 28, 20],
  }
  applyAngles(r, s, a)
  closeFingers(r, s, a, surface, {
    press: 0.0005,
    limit: { mcp: 84, pip: 100, dip: 68 },
    coupling: 0.66,
  })
  if (thumb && radius > 0.005) {
    const f = armFrame(s)
    const hand = r.bones[limb(s).hand]
    const hq = hand.getWorldQuaternion(new Quaternion())
    const wristDir = f.handLong.clone().negate().applyQuaternion(hq)
    wristDir.addScaledVector(axis, -wristDir.dot(axis)).normalize()
    const i1 = fingerCapsules(r, s, 'Index')[0]
    const proj = i1.a.clone().sub(start).dot(axis)
    const goal = start
      .clone()
      .addScaledVector(axis, proj)
      .addScaledVector(wristDir, radius + 0.011)
    const i2 = fingerCapsules(r, s, 'Index')[1]
    placeThumb(r, s, a, {
      point: goal,
      facing: i2.palmar.clone(),
      avoid: union(surface, capsuleSurface(i2)),
      avoidMargin: 0.006,
      pad: 1,
      along: 0.65,
      prefer: [28, 34, 24, 28, 20],
      limits: [
        [-8, 44],
        [0, 52],
        [0, 48],
        [0, 62],
        [0, 72],
      ],
    })
  }
}

/** Turn both hands across a rigid shaft, keeping their grip centres where the arms reached. */
function alignShaft(r: MovementRig) {
  const along = worldGrip(r, 1).sub(worldGrip(r, -1)).normalize()
  for (const s of [1, -1] as const) {
    const j = limb(s),
      center = worldGrip(r, s)
    const across = worldGrip(r, s, 0.03).sub(center).normalize()
    const target = along.clone().multiplyScalar(across.dot(along) < 0 ? -1 : 1)
    const turn = new Quaternion().setFromUnitVectors(across, target)
    const q = turn.multiply(r.bones[j.hand].getWorldQuaternion(new Quaternion()))
    reachPalm(r, s, center, q, gripPoint(s), r.bones[j.fore].getWorldPosition(new Vector3()))
  }
}

/** The final shaft passes through both hands even between the authored beats. */
export function refitCarriedShaft(r: MovementRig, id: AuthoredId, thumb = false) {
  const gear = scores[id].gear
  if (!gear?.includes('stick') && !gear?.includes('towel')) return
  const axis = worldGrip(r, 1).sub(worldGrip(r, -1)).normalize()
  for (const s of [1, -1] as const)
    wrapHandle(r, s, worldGrip(r, s), axis, gear.includes('stick') ? 0.011 : 0.015, thumb)
}

export function fitGuideGrips(r: MovementRig, id: AuthoredId, reaches: (Reach | undefined)[]) {
  const gear = scores[id].gear ?? []
  if (gear.includes('stick') || gear.includes('towel')) {
    alignShaft(r)
    refitCarriedShaft(r, id, true)
    return
  }
  for (const s of [1, -1] as const) {
    const mark = markOf(reaches[s === 1 ? 0 : 1])
    if (mark === 'seat' || mark === 'bar') {
      const seat = mark === 'seat'
      wrapHandle(
        r,
        s,
        fixturePoint(id, mark, s),
        seat ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0),
        seat ? 0.009 : 0.016,
      )
    } else if (
      (gear.includes('footStrap') || gear.includes('quadStrap')) &&
      (id !== 'strap-itb' || s === -1)
    ) {
      const hook = id !== 'tibial-tensioner-strap'
      const center = worldGrip(r, s, 0, hook)
      const axis = worldGrip(r, s, 0.02, hook).sub(center).normalize()
      wrapHandle(r, s, center, axis, hook ? 0.004 : 0.012)
    }
  }
}

/**
 * The floor the fingers are lowered onto. The rig's fingertip points sit under the pulp, and the
 * physics check counts a point more than 5 mm below the floor as sunk, so the capsules stop 6 mm
 * above it, where the soft skin of a loaded pad flattens onto the floor.
 */
const FLOOR = halfSpace(new Vector3(0, 0.006, 0), new Vector3(0, 1, 0))
/** A palm this close to the floor, facing it, is bearing weight; it eases out over the next 3 cm. */
const PLANTED_HEIGHT = 0.03
const smooth = (v: number) => {
  const u = Math.min(1, Math.max(0, v))
  return u * u * (3 - 2 * u)
}
/**
 * A planted palm lets its fingers lie on the floor. The preset `onFloor` hand is straight and
 * parallel, so on a hand whose knuckles arch or whose wrist is tilted some fingers hover and
 * others dig in. The Hand Lab floor-palm solver starts them lifted and lowers each phalanx until it
 * rests on the floor, the way a loaded hand spreads its pads. The result is blended in by how
 * planted the palm is, so a hand touching down or lifting off changes shape smoothly. Hands that
 * are not planted, and grips, are left as the guide authored them.
 */
export function conformPalmsToFloor(r: MovementRig) {
  const now = measure(r)
  for (const s of [1, -1] as const) {
    const hand = r.bones[limb(s).hand],
      frame = s === 1 ? limbFrames.left : limbFrames.right
    const pad = hand.localToWorld(palmPad(s))
    const down = -new Vector3(...frame.palmSurface).applyQuaternion(
      hand.getWorldQuaternion(new Quaternion()),
    ).y
    const weight = (1 - smooth((pad.y - PLANTED_HEIGHT) / 0.03)) * smooth((down - 0.7) / 0.15)
    if (weight <= 0) continue
    // The shape the guide gave the hand, read back from the rig.
    const key = (s === 1 ? 'L.' : 'R.') as 'L.' | 'R.'
    const given = anglesOf(handShape(onFloor))
    const names = ['index', 'middle', 'ring', 'little'] as const
    for (const joint of ['mcp', 'pip', 'dip'] as const)
      names.forEach((n, i) => (given[joint][i] = now[key + n + '.' + joint]))
    const a = anglesOf(handShape(onFloor))
    a.mcp = [-24, -24, -24, -24]
    a.pip = [0, 0, 0, 0]
    a.dip = [0, 0, 0, 0]
    applyAngles(r, s, a)
    closeFingers(r, s, a, FLOOR, {
      press: 0.0005,
      limit: { mcp: 30, pip: 25, dip: 20 },
      coupling: 0,
      touch: 'pads',
    })
    // Fingers rest on the floor, never pressed back past straight. The scanned bind hands differ a
    // degree or so between sides, so straight keeps the 2 degrees `check:hands` leaves for that.
    for (const joint of ['mcp', 'pip', 'dip'] as const)
      for (let i = 0; i < 4; i++) {
        const floor = joint === 'mcp' ? -30 : 2
        a[joint][i] = Math.max(floor, given[joint][i] + (a[joint][i] - given[joint][i]) * weight)
      }
    applyAngles(r, s, a)
  }
}
