/** Static geometry for the weight-bearing props, written as MJCF. Shapes follow `physics/props.ts`. */
import { scores, type AuthoredId } from '../../src/studio/choreography'
import type { Side } from '../../src/studio/clips'
import { chairSeat } from '../../src/studio/props/chair'

export function propsFor(id: AuthoredId, side: Side) {
  const s = scores[id],
    gear = s.gear ?? [],
    out: string[] = [],
    sign = side === 'left' ? 1 : -1
  if (gear.includes('longRoll'))
    out.push(
      '<geom conaffinity="2" type="cylinder" fromto="0 0.052 -0.76 0 0.052 0.025" size="0.052"/>',
    )
  if (gear.includes('crossRoll'))
    out.push(
      '<geom conaffinity="2" type="cylinder" fromto="-0.24 0.052 -0.37 0.24 0.052 -0.37" size="0.052"/>',
    )
  if (gear.includes('pillow'))
    out.push('<geom conaffinity="2" type="ellipsoid" pos="0 0.06 -0.045" size="0.19 0.065 0.2"/>')
  if (gear.includes('ball'))
    out.push('<geom conaffinity="2" type="sphere" pos="0 0.32 -0.16" size="0.32"/>')
  if (gear.includes('bed'))
    out.push('<geom conaffinity="2" type="box" pos="0 0.289 -0.6" size="0.43 0.289 0.7"/>')
  if (gear.includes('step'))
    out.push(
      id === 'step-heel-drop'
        ? '<geom conaffinity="2" type="box" pos="0 0.076 0.31" size="0.315 0.076 0.145"/>'
        : `<geom conaffinity="2" type="box" pos="${sign * 0.095} 0.08 0.56" size="0.15 0.08 0.175"/>`,
    )
  const seated = s.posture === 'chair' || s.posture === 'figureFour'
  if (seated) {
    const c = chairSeat(id, side)
    out.push(
      `<geom conaffinity="2" type="box" pos="0 ${c.top - 0.02} ${c.z}" size="${c.width / 2} 0.02 ${c.depth / 2}"/>`,
    )
  }
  return { xml: out.map((g) => '    ' + g).join('\n'), count: out.length }
}
