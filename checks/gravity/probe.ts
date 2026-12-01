import { from } from '../../asset-pipeline/motion/geometry'
import { createMovementRig } from '../../src/motion/movementRig'
import { sampleStudio } from '../../src/motion/studio/sample'
import { newProject } from '../../src/studio/project'
import { SEGS } from './segments'
import { posedVertices, segmentHulls, segmentLows, settle, vertexSegments } from './engine'
import { holdsFor } from './holds'
import { propsFor } from './props'
const [id, t, seconds] = process.argv.slice(2)
const rig = createMovementRig(),
  skin = await from('src/motion/studio/assets/performer.glb', true)
const owner = vertexSegments(skin)
sampleStudio(rig, id as any, +t, 'left', newProject())
rig.root.updateMatrixWorld(true)
const hulls = segmentHulls(rig, posedVertices(rig, skin), owner)
const hold = holdsFor(id as any, +t, rig, segmentLows(rig, hulls))
console.log(hold.why.join('\n'))
if (process.env.ALL) for (let i = 0; i < SEGS.length; i++) hold.held.add(i)
if (process.env.NOTIE) hold.ties.length = 0
const r = settle(
  rig,
  hulls,
  { held: hold.held, pinned: hold.pinned, ties: hold.ties, props: propsFor(id as any, 'left').xml },
  seconds ? +seconds : 2.5,
)
console.log({ ...r, segs: undefined })
for (const [i, s] of r.segs.entries())
  console.log(
    SEGS[i].name.padEnd(10),
    s.held ? 'held' : 'free',
    'low0',
    (s.low0 * 1000).toFixed(0),
    'low1',
    (s.low1 * 1000).toFixed(0),
    'drop',
    (s.drop * 1000).toFixed(0),
    'slide',
    (s.slide * 1000).toFixed(0),
    'turn',
    s.turn.toFixed(1),
  )

console.log(
  'com0',
  r.com0.map((v) => (v * 1000).toFixed(0)).join(','),
  'support',
  r.support0
    .map(
      (c) =>
        SEGS[c[2]]?.name +
        '@' +
        (c[0] * 1000).toFixed(0) +
        ',' +
        (c[1] * 1000).toFixed(0) +
        ' d' +
        (c[3] * 1000).toFixed(1),
    )
    .join(' '),
)

console.log(
  'support1',
  r.support1
    .map(
      (c) =>
        SEGS[c[2]]?.name +
        '@' +
        (c[0] * 1000).toFixed(0) +
        ',' +
        (c[1] * 1000).toFixed(0) +
        ' d' +
        (c[3] * 1000).toFixed(1),
    )
    .join(' '),
)
