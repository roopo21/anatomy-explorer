/** Shoulder, elbow and hand positions (mm) at chosen times: npx tsx checks/gravity/hands-at.ts <id> t1,t2 */
import { Vector3 } from 'three'
import { createMovementRig } from '../../src/motion/movementRig'
import { sampleStudio } from '../../src/motion/studio/sample'
import { newProject } from '../../src/studio/project'
import { limb } from '../../src/motion/anatomy'
const [id, times] = process.argv.slice(2)
const r = createMovementRig()
const f = (v: Vector3) =>
  v
    .toArray()
    .map((a) => (a * 1000).toFixed(0))
    .join(',')
for (const t of times.split(',').map(Number)) {
  sampleStudio(r, id as any, t, 'left', newProject())
  r.root.updateMatrixWorld(true)
  for (const s of [1, -1] as const) {
    const j = limb(s)
    const sh = r.bones[j.arm ?? (s === 1 ? 6 : 9)].getWorldPosition(new Vector3()),
      hd = r.bones[j.hand].getWorldPosition(new Vector3()),
      el = r.bones[j.fore].getWorldPosition(new Vector3())
    console.log(
      't',
      t,
      s === 1 ? 'L' : 'R',
      'shoulder',
      f(sh),
      'elbow',
      f(el),
      'hand',
      f(hd),
      'dist',
      (sh.distanceTo(hd) * 1000).toFixed(0),
    )
  }
}
