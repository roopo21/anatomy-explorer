/**
 * Print how far every body region is above the floor at chosen moments of a guide.
 *   npx tsx checks/audit-contact.ts --only ninety-ninety [--times 0,2.5] [--side left]
 * Default times are the beats. Millimetres; the floor is 0; negative is sunk.
 */
import { parseArgs } from 'node:util'
import { createMovementRig } from '../src/motion/movementRig'
import { regionGaps } from '../src/motion/physics/contact'
import { scores, type AuthoredId } from '../src/studio/choreography'
import { sampleGuide } from '../src/motion/studio/guides/sampleGuide'
import type { Side } from '../src/studio/clips'

const { values } = parseArgs({
  options: { only: { type: 'string' }, times: { type: 'string' }, side: { type: 'string' } },
})
const rig = createMovementRig()
for (const id of values.only!.split(',') as AuthoredId[]) {
  const times = values.times
    ? values.times.split(',').map(Number)
    : [...new Set(scores[id].frames.map((f) => f.time))]
  console.log('== ' + id)
  for (const t of times) {
    sampleGuide(rig, id, t, (values.side ?? 'left') as Side)
    rig.root.updateMatrixWorld(true)
    const gaps = regionGaps(rig)
    console.log(
      t.toFixed(2).padStart(6) +
        ' s  ' +
        Object.entries(gaps)
          .map(([k, v]) => k + ' ' + Math.round(v! * 1000))
          .join('  '),
    )
  }
}
rig.skeleton.dispose()
