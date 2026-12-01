/**
 * Per-frame report of the 90/90 switch between two times: how far the sit bones are off the floor
 * (a lifted pelvis), how high each foot and shin hover, hip and knee angles, ankle spread.
 *   npx tsx checks/gravity/sweep-ninety.ts [from] [to] [step]
 */
import cloud from '../../src/motion/studio/guides/contact-cloud.json'
import { createMovementRig } from '../../src/motion/movementRig'
import { joints } from '../../src/motion/joints'
import { measure } from '../../src/motion/anatomy'
import { sampleGuideRaw } from '../../src/motion/studio/guides/sampleGuide'

const [from = '0', to = '2.2', step = '0.1'] = process.argv.slice(2)
const samples = cloud.map((row: number[], i: number) =>
  Float32Array.from(row, (n, k) => n / 1000 - joints[i][2][k % 3]),
)
const r = createMovementRig()
const low = (i: number) => {
  const m = r.bones[i].matrixWorld.elements,
    a = samples[i]
  let lo = Infinity
  for (let k = 0; k < a.length; k += 3)
    lo = Math.min(lo, m[13] + m[1] * a[k] + m[5] * a[k + 1] + m[9] * a[k + 2])
  return lo * 1000
}
const toes = (side: string) =>
  joints.flatMap(([n], i) => (n.startsWith(side) && /Toe/.test(n) ? [i] : []))
const legLow = (thigh: number, side: string) =>
  Math.min(low(thigh + 1), low(thigh + 2), ...toes(side).map(low))
console.log('t     seat   Lleg   Rleg | L flex abd rot knee | R flex abd rot knee | pelvisY')
for (let t = +from; t <= +to + 1e-9; t += +step) {
  sampleGuideRaw(r, 'ninety-ninety', t, 'left')
  r.root.updateMatrixWorld(true)
  const m = measure(r)
  const seat = Math.min(low(0), low(12), low(15))
  const f = (k: string) => m[k].toFixed(0).padStart(4)
  console.log(
    t.toFixed(2).padEnd(5),
    seat.toFixed(0).padStart(5),
    legLow(12, 'left').toFixed(0).padStart(6),
    legLow(15, 'right').toFixed(0).padStart(6),
    '|',
    f('L.hip.flexion'),
    f('L.hip.abduction'),
    f('L.hip.rotation'),
    f('L.knee.flexion'),
    '|',
    f('R.hip.flexion'),
    f('R.hip.abduction'),
    f('R.hip.rotation'),
    f('R.knee.flexion'),
    '|',
    (r.bones[0].getWorldPosition(new (r.root.position.constructor as any)()).y * 1000).toFixed(0),
  )
}
