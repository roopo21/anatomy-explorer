/** Print the lowest point of every segment (mm above the floor) at chosen times: npx tsx checks/gravity/lows.ts <id> t1,t2,... */
import { from } from '../../asset-pipeline/motion/geometry'
import { createMovementRig } from '../../src/motion/movementRig'
import { sampleStudio } from '../../src/motion/studio/sample'
import { newProject } from '../../src/studio/project'
import { lowestHandBone } from '../../src/motion/studio/guides/ground'
import { SEGS, segIndex } from './segments'
import { posedVertices, segmentHulls, segmentLows, vertexSegments } from './engine'
const [id, times, side = 'left'] = process.argv.slice(2)
const rig = createMovementRig(),
  skin = await from('src/motion/studio/assets/performer.glb', true),
  owner = vertexSegments(skin)
console.log(
  't     ' + SEGS.map((s) => s.name.replace('forearm', 'fore').slice(0, 7).padStart(7)).join(' '),
)
for (const t of times.split(',').map(Number)) {
  sampleStudio(rig, id as any, t, side as any, newProject())
  rig.root.updateMatrixWorld(true)
  const low = segmentLows(rig, segmentHulls(rig, posedVertices(rig, skin), owner)).map(
    (v) => v * 1000,
  )
  low[segIndex('L.hand')] = lowestHandBone(rig, 1) * 1000
  low[segIndex('R.hand')] = lowestHandBone(rig, -1) * 1000
  console.log(t.toFixed(2).padEnd(5), low.map((v) => v.toFixed(0).padStart(7)).join(' '))
}
