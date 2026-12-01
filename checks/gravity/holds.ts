/**
 * Which segments the person is holding up on purpose, and which are simply resting, at a given
 * instant of a guide. This is the test's own model of intent and it is deliberately simple: it
 * reads the pose the rig actually reached (measured joint angles), not what the choreography
 * says it asked for, so a floating limb cannot excuse itself by being authored.
 *
 *  - Standing, seated, kneeling and every other upright or supported-by-limbs posture: the whole
 *    body is held (muscles keep the shape; the engine only checks that it would stay up).
 *  - Lying (supine, prone, side): the trunk keeps its authored curve, but the head and any limb
 *    lying along the floor is relaxed. A limb is "lying" when it is nearly straight at the hip
 *    and knee (or, for an arm, hangs near the side) and no hand holds it or is held.
 *  - A hand on a wall, door, post, bar or table is pinned in space.
 */
import { measure } from '../../src/motion/anatomy'
import { scores, type AuthoredId } from '../../src/studio/choreography'
import type { MovementRig } from '../../src/motion/movementRig'
import { SEGS, segIndex } from './segments'

const LYING = new Set(['supine', 'prone', 'side'])
const FIXED = new Set(['wall', 'door', 'post', 'bar', 'table'])
/** Guides whose limbs are lifted or crossed on purpose, listed with the reason, so they are held. */
export const LIFTED: Record<string, string> = {}

export type Hold = {
  held: Set<number>
  pinned: Set<number>
  ties: [number, number][]
  /** One short line per decision, for the report. */
  why: string[]
}

/** The leg segment a hand mark such as Ashin or ownKnee names, for a hand on the given side. */
function legTarget(mark: string | undefined, handSide: 'L' | 'R'): number | undefined {
  if (!mark) return undefined
  const m = /^(A|B|own)?(Thigh|Shin|Knee|Heel|Instep|Toe)/i.exec(mark)
  if (!m) return undefined
  // A is the working side (left when sampled on the left); B the other; own the hand's side.
  const who = m[1] === 'A' ? 'L' : m[1] === 'B' ? 'R' : handSide
  const part = m[2].toLowerCase()
  const seg = part === 'thigh' ? 'thigh' : part === 'shin' || part === 'knee' ? 'shin' : 'foot'
  return segIndex(who + '.' + seg)
}
const markName = (r: unknown): string | undefined =>
  typeof r === 'string' ? r : Array.isArray(r) && typeof r[0] === 'string' ? r[0] : undefined

/** Contact marks in force at time t: beats accumulate until they are changed. */
export function marksAt(id: AuthoredId, t: number) {
  let ga: string | undefined, gb: string | undefined
  for (const fr of scores[id].frames) {
    if (fr.time > t + 1e-6) break
    if ('ga' in fr.pose) ga = markName(fr.pose.ga)
    if ('gb' in fr.pose) gb = markName(fr.pose.gb)
  }
  return { ga, gb }
}

export function holdsFor(id: AuthoredId, t: number, rig: MovementRig, lows: number[]): Hold {
  const posture = scores[id].posture
  const all = new Set(SEGS.map((_, i) => i))
  const why: string[] = []
  const pinned = new Set<number>()
  const ties: [number, number][] = []
  const { ga, gb } = marksAt(id, t)
  for (const [mark, side] of [
    [ga, 'L'],
    [gb, 'R'],
  ] as const) {
    const target = legTarget(mark, side)
    if (target !== undefined) {
      ties.push([segIndex(side + '.hand'), target])
      why.push(`${side} hand holds ${SEGS[target].name}`)
    }
  }
  for (const [mark, name] of [
    [ga, 'L.hand'],
    [gb, 'R.hand'],
  ] as const)
    if (mark && FIXED.has(mark)) {
      pinned.add(segIndex(name))
      why.push(`${name} pinned: grips the ${mark}`)
    }
  if (!LYING.has(posture) || id in LIFTED) {
    why.push(id in LIFTED ? 'whole body held: ' + LIFTED[id] : `${posture}: whole body held`)
    return { held: all, pinned, ties, why }
  }
  const m = measure(rig)
  const held = new Set<number>()
  for (const i of [0, 1, 2, 3]) held.add(i)
  why.push('trunk held at its authored curve')
  // A head that the pose carries well clear of the support is lifted by the neck muscles (cobra,
  // sphinx); a head near the floor or a pillow is resting.
  const headRests = lows[segIndex('head')] < 0.1
  if (headRests) why.push('head relaxed: it lies within 100 mm of its support')
  else {
    held.add(segIndex('neck'))
    held.add(segIndex('head'))
    why.push(
      `head held: carried ${(lows[segIndex('head')] * 1000).toFixed(0)} mm above the support`,
    )
  }
  for (const side of ['L', 'R'] as const) {
    const k = side + '.'
    const mark = side === 'L' ? ga : gb
    const holdsSomething = !!mark && mark !== 'free' && !FIXED.has(mark)
    const arm = ['arm', 'forearm', 'hand'].map((n) => segIndex(k + n))
    const armHangs = m[k + 'shoulder.elevation'] < 35 && m[k + 'elbow.flexion'] < 70
    if (holdsSomething || !armHangs) {
      arm.forEach((i) => held.add(i))
      why.push(
        `${side} arm held: ${holdsSomething ? 'its hand is placed on ' + mark : `raised ${m[k + 'shoulder.elevation'].toFixed(0)} deg, elbow ${m[k + 'elbow.flexion'].toFixed(0)}`}`,
      )
    } else
      why.push(
        `${side} arm relaxed: beside the body (shoulder ${m[k + 'shoulder.elevation'].toFixed(0)} deg)`,
      )
    const leg = ['thigh', 'shin', 'foot'].map((n) => segIndex(k + n))
    const hip = m[k + 'hip.flexion'],
      knee = m[k + 'knee.flexion']
    const grabbed = ties.some(([, target]) => leg.includes(target))
    const lying = hip < 25 && hip > -20 && knee < 25
    if (!lying || grabbed) {
      leg.forEach((i) => held.add(i))
      why.push(
        `${side} leg held: hip ${hip.toFixed(0)}, knee ${knee.toFixed(0)}${grabbed ? ' and a hand holds it' : ''}`,
      )
    } else
      why.push(
        `${side} leg relaxed: lies along the floor (hip ${hip.toFixed(0)}, knee ${knee.toFixed(0)})`,
      )
  }
  return { held, pinned, ties, why }
}
