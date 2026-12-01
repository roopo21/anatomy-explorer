/**
 * Which part of the body is how far above the floor, from the performer's skin witnesses.
 * `check:physics` only asks whether the lowest point rests; a supine body can lie on its back with
 * the heels hanging 6 cm in the air and still pass that. This answers the question a person asks
 * when they look at the figure: does each part that should be lying on the floor touch it?
 */
import { indexOfJoint, joints, type Joint } from '../joints'
import type { MovementRig } from '../movementRig'
import { witnessAlong, witnessJoint, worldWitnesses } from './body'

const idx = (names: string[]) => names.map((n) => indexOfJoint[n as Joint])
const named = (side: 'left' | 'right', re: RegExp) =>
  joints.flatMap(([n], i) => (n.startsWith(side) && re.test(n) ? [i] : []))
export type Region =
  | 'head'
  | 'upperBack'
  | 'lowerBack'
  | 'pelvis'
  | 'thighL'
  | 'thighR'
  | 'kneeL'
  | 'kneeR'
  | 'shinL'
  | 'shinR'
  | 'footL'
  | 'footR'
  | 'armL'
  | 'armR'
  | 'forearmL'
  | 'forearmR'
  | 'handL'
  | 'handR'
/** Joint indices of each region. */
export const REGIONS: Record<Exclude<Region, 'kneeL' | 'kneeR'>, number[]> = {
  head: idx(['neck', 'head']),
  upperBack: idx(['chest', 'spine', 'leftShoulder', 'rightShoulder']),
  lowerBack: idx(['lumbar']),
  pelvis: [0],
  thighL: idx(['leftThigh']),
  thighR: idx(['rightThigh']),
  shinL: idx(['leftShin']),
  shinR: idx(['rightShin']),
  footL: [indexOfJoint.leftFoot, ...named('left', /Toe/)],
  footR: [indexOfJoint.rightFoot, ...named('right', /Toe/)],
  armL: idx(['leftArm']),
  armR: idx(['rightArm']),
  forearmL: idx(['leftForearm', 'leftUlna']),
  forearmR: idx(['rightForearm', 'rightUlna']),
  handL: named('left', /Hand|Thumb|Index|Middle|Ring|Little/),
  handR: named('right', /Hand|Thumb|Index|Middle|Ring|Little/),
}
const regionOf = new Map<number, Region>()
for (const [name, list] of Object.entries(REGIONS))
  for (const i of list) regionOf.set(i, name as Region)
/**
 * The thigh and shin are split along the bone: `thigh` also holds the buttock, so a body can rest
 * on it while the knee hangs in the air. `knee` is the lower third of the thigh and the upper
 * part of the shin, which is where the knee lies on the floor in a 90/90 or a kneel.
 */
const KNEE: Record<number, Region> = {
  [indexOfJoint.leftThigh]: 'kneeL',
  [indexOfJoint.rightThigh]: 'kneeR',
}
const kneeOf = (k: number): Region | undefined =>
  KNEE[witnessJoint[k]] && witnessAlong[k] < -0.28 ? KNEE[witnessJoint[k]] : undefined
const buffer = new Float32Array(witnessJoint.length * 3)
/**
 * Height of the lowest skin point of every region above `level` (the floor), in metres. A region
 * with no witnesses is absent. Call after `updateMatrixWorld`.
 */
export function regionGaps(r: MovementRig, level = 0): Partial<Record<Region, number>> {
  const p = worldWitnesses(r, buffer),
    out: Partial<Record<Region, number>> = {}
  for (let k = 0; k < witnessJoint.length; k++) {
    const region = regionOf.get(witnessJoint[k])
    if (!region) continue
    const y = p[k * 3 + 1] - level
    if (!(region in out) || y < out[region]!) out[region] = y
    const knee = kneeOf(k)
    if (knee && (!(knee in out) || y < out[knee]!)) out[knee] = y
  }
  return out
}

/**
 * The gaps with the body rested on its own lowest non-hand point, and which region that is: what
 * the figure would look like once it has settled onto the floor. Hands are placed by contacts.
 */
export function restedGaps(r: MovementRig) {
  const p = worldWitnesses(r, buffer)
  let low = Infinity,
    on: Region | undefined
  for (let k = 0; k < witnessJoint.length; k++) {
    const region = regionOf.get(witnessJoint[k])
    if (region && !region.startsWith('hand') && p[k * 3 + 1] < low) {
      low = p[k * 3 + 1]
      on = region
    }
  }
  return { on, gaps: regionGaps(r, low) }
}
