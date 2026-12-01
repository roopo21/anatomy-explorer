/** Print the centre-of-mass margin and lowest regions per frame: npx tsx checks/gravity/margin.ts <id> [from] [to] */
import { from } from '../../asset-pipeline/motion/geometry'
import { createMovementRig } from '../../src/motion/movementRig'
import { scores } from '../../src/studio/choreography'
import { SEGS } from './segments'
import { vertexSegments } from './engine'
import { kinematics } from './kinematics'
const [id, a = '0', b = '99'] = process.argv.slice(2)
const rig = createMovementRig(),
  skin = await from('src/motion/studio/assets/performer.glb', true)
const k = kinematics(rig, skin, vertexSegments(skin), id as any, 'left', () => false, false)
void scores
for (let f = 0; f < k.low.length; f++) {
  const t = (f * 2) / 60
  if (t < +a || t > +b || f % 3) continue
  const low = k.low[f]
  const near = SEGS.map((s, i) => [s.name, low[i]] as const)
    .filter(([, v]) => v < 40)
    .map(([n, v]) => `${n}:${v.toFixed(0)}`)
  console.log(t.toFixed(2), 'margin', k.margins[f]?.toFixed(0), near.join(' '))
}
