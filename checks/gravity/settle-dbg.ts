/** What the settle step moved for a guide's first beat: npx tsx checks/gravity/settle-dbg.ts <id> [frame] */
import { createMovementRig } from '../../src/motion/movementRig'
import { scores } from '../../src/studio/choreography'
import { settle } from '../../src/motion/physics/settle'
import { applyAngles } from '../../src/motion/studio/guides/sampleGuide'
import { postures } from '../../src/motion/studio/guides/postures'
const [id, frame = '0'] = process.argv.slice(2)
const r = createMovementRig()
const f = scores[id as keyof typeof scores].frames[+frame]
const p = { ...postures[scores[id as keyof typeof scores].posture].pose, ...f.pose }
const res = settle(r, id as any, p, applyAngles as any)
console.log('held', JSON.stringify(f.pose.held ?? 'auto'))
for (const m of res.moved)
  if (Math.abs(m.to - m.from) > 0.01)
    console.log(m.limb, m.at, m.from.toFixed(1), '->', m.to.toFixed(1))
