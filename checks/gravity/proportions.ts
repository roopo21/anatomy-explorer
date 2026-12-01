/** Segment lengths of the rig against Drillis and Contini (1966) ratios: npx tsx checks/gravity/proportions.ts */
import { Vector3 } from 'three'
import { createMovementRig, restPose } from '../../src/motion/movementRig'
import { joints } from '../../src/motion/joints'
const r = createMovementRig()
restPose(r)
r.root.updateMatrixWorld(true)
const at = (name: string) => {
  const i = joints.findIndex(([n]) => n === name)
  return r.bones[i].getWorldPosition(new Vector3())
}
const d = (a: string, b: string) => at(a).distanceTo(at(b))
const names = joints.map(([n]) => n)
const top = Math.max(...names.map((n) => at(n).y))
const head = at('head').y
const upper = d('leftArm', 'leftForearm'),
  fore = d('leftForearm', 'leftHand'),
  thigh = d('leftThigh', 'leftShin'),
  shin = d('leftShin', 'leftFoot')
const H = head + 0.12
console.log(
  'joints with head',
  names
    .filter((n) => /head|neck|hand|Toe/.test(n))
    .slice(0, 8)
    .join(','),
)
console.log('estimated height (head joint + 0.12)', H.toFixed(3), 'highest joint', top.toFixed(3))
for (const [n, v, ratio] of [
  ['upper arm (shoulder-elbow)', upper, 0.186],
  ['forearm (elbow-wrist)', fore, 0.146],
  ['thigh', thigh, 0.245],
  ['shin', shin, 0.246],
] as const)
  console.log(
    n.padEnd(28),
    v.toFixed(3),
    'm',
    ((v / H) * 100).toFixed(1) + '% of H',
    ' norm',
    (ratio * 100).toFixed(1) + '%',
    ' norm length',
    (ratio * H).toFixed(3),
  )
console.log(
  'shoulder-to-wrist',
  (upper + fore).toFixed(3),
  'norm',
  ((0.186 + 0.146) * H).toFixed(3),
  '; plus hand 0.108H',
  ((0.186 + 0.146 + 0.108) * H).toFixed(3),
)
