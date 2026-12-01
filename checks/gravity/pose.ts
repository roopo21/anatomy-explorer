/**
 * Print what a pose looks like in numbers at chosen times, for authoring floor postures:
 * where the pelvis, knees and feet are (metres, world), the joint angles of both legs, and the
 * lowest point of each foot and shin. npx tsx checks/gravity/pose.ts <id> t1,t2,... [side]
 */
import { createMovementRig } from '../../src/motion/movementRig'
import { sampleStudio } from '../../src/motion/studio/sample'
import { newProject } from '../../src/studio/project'
import { measure, limb } from '../../src/motion/anatomy'
import { lowestLegPoint, lowestHandBone } from '../../src/motion/studio/guides/ground'
import { Vector3 } from 'three'
const [id, times, side = 'left'] = process.argv.slice(2)
const rig = createMovementRig()
const at = (i: number) => rig.bones[i].getWorldPosition(new Vector3())
const f = (v: number, n = 0) => v.toFixed(n).padStart(5 + n)
const mm = (v: number) => f(v * 1000)
for (const t of times.split(',').map(Number)) {
  sampleStudio(rig, id as any, t, side as any, newProject())
  rig.root.updateMatrixWorld(true)
  const m = measure(rig),
    pelvis = at(0)
  console.log(`t=${t}  pelvis x${mm(pelvis.x)} y${mm(pelvis.y)} z${mm(pelvis.z)} mm`)
  for (const s of [1, -1] as const) {
    const k = s === 1 ? 'L.' : 'R.',
      j = limb(s),
      knee = at(j.shin),
      foot = at(j.foot),
      low = lowestLegPoint(rig, s)
    console.log(
      `  ${k} hip flex${f(m[k + 'hip.flexion'])} abd${f(m[k + 'hip.abduction'])} rot${f(m[k + 'hip.rotation'])}` +
        ` | knee${f(m[k + 'knee.flexion'])} | ankle pf${f(m[k + 'ankle.plantarflexion'])} ev${f(m[k + 'ankle.eversion'])}` +
        ` | knee xyz ${mm(knee.x)} ${mm(knee.y)} ${mm(knee.z)} | ankle ${mm(foot.x)} ${mm(foot.y)} ${mm(foot.z)} | legLow ${mm(low.y)} @${mm(low.x)},${mm(low.z)}` +
        ` | hand ${mm(lowestHandBone(rig, s))}`,
    )
  }
  console.log(
    `  trunk flex${f(m['trunk.flexion'])} rot${f(m['trunk.rotation'])} lat${f(m['trunk.lateral'])}`,
  )
}
