import { Vector3 } from 'three'
import { limb, setArm, turn } from '../../motion/anatomy'
import {
  applyAngles,
  clearance,
  closeFingers,
  cylinder,
  fingerCapsules,
  placeThumb,
} from '../../motion/hands/fit'
import { relaxedAngles } from '../../motion/hands/shapes'
import { palmPad } from '../../motion/studio/anchors'
import type { Gesture } from '../types'
import { handNotes, placeHand, sitInChair, V, wristOf } from './kit'

export const rest: Gesture[] = [
  {
    id: 'relaxed-hang',
    name: 'Relaxed hand, arm hanging',
    group: 'rest',
    form: 'Standing at rest with the arm hanging freely beside (clear of) the thigh: shoulder abducted ~13 deg so the hand clears lateral thigh tissue. Forearm near neutral (pronation ~78 deg) so the palm faces inward toward the thigh and the thumb faces forward. Wrist in ~5 deg extension and ~6 deg ulnar deviation; passive tenodesis and gravity bring the fingers into the cascade (MCP 23–47, PIP 31–47, DIP 14–18), thumb lightly beside the index.',
    duration: 1,
    moments: [{ t: 0, label: 'Rest' }],
    build({ r, side }) {
      setArm(r, side, [3, 13, 10, 78, 5, 0, -6])
      r.root.updateMatrixWorld(true)
      applyAngles(r, side, relaxedAngles(5))
      const w = wristOf(r, side)
      return { props: [], focus: w.add(new Vector3(0, -0.07, 0.01)), span: 0.14 }
    },
  },
  {
    id: 'relaxed-thigh',
    name: 'Relaxed hand resting on thigh',
    group: 'rest',
    form: 'Seated on a chair with both feet flat, trunk leaned about 10 degrees forward. The upper arm rests beside the torso, elbow flexed about 50 degrees, forearm pronated about 140 so the heel of the palm lies on the top of the mid-thigh (68 mm tissue radius) with the fingers draped along it, pads touching. Wrist extension stays near 40 (the forearm slopes down to the hand; Hume 1990 functional extension is about 30, active limit 70) and ulnar deviation under 20.',
    duration: 1,
    moments: [{ t: 0, label: 'Rest' }],
    build({ r, side }) {
      const seat = sitInChair(r)
      // A relaxed sitter leans a little forward over the thighs (10 degrees of trunk flexion).
      for (const [b, share] of [
        [1, 0.36],
        [2, 0.38],
        [3, 0.26],
      ] as const)
        r.bones[b].quaternion.copy(turn(V(1, 0, 0), 10 * share))
      r.root.updateMatrixWorld(true)
      const j = limb(side)
      const hip = r.bones[j.thigh].getWorldPosition(V())
      const knee = r.bones[j.shin].getWorldPosition(V())
      const femurAxis = knee.clone().sub(hip).normalize()
      // Soft-tissue thigh radius tapers from ~78 mm mid-thigh to ~66 mm near the knee.
      const thighR = 0.068
      const restAt = hip
        .clone()
        .lerp(knee, 0.5)
        .add(V(0, thighR + 0.012, 0))
      const thighSurface = cylinder(hip, femurAxis, thighR)

      // Palm rests along the upper slope of the thigh, fingers pointing gently forward along the thigh.
      placeHand(
        r,
        side,
        restAt.clone().add(V(0, 0.024, -0.01)),
        femurAxis
          .clone()
          .add(V(side * 0.04, -0.05, 0.25))
          .normalize(),
        V(-side * 0.5, -1, 0),
        V(side * 0.35, 0.55, -0.25),
        true,
      )
      r.root.updateMatrixWorld(true)

      const a = relaxedAngles(6)
      a.mcp = [10, 12, 14, 16]
      a.pip = [10, 12, 16, 18]
      a.dip = [4, 6, 8, 8]
      applyAngles(r, side, a)
      // Drape gently onto the thigh tissue cylinder without pushing fingertips through it.
      closeFingers(r, side, a, thighSurface, {
        press: 0.0,
        limit: { mcp: 45, pip: 55, dip: 35 },
        touch: 'pads',
      })
      const idx = fingerCapsules(r, side, 'Index')[0]
      placeThumb(r, side, a, {
        point: idx.a
          .clone()
          .lerp(idx.b, 0.45)
          .add(V(side * 0.018, 0.006, 0)),
        avoid: thighSurface,
        prefer: [10, 14, 4, 12, 12],
      })

      const palm = r.bones[j.hand].localToWorld(palmPad(side))
      const gaps = (['Index', 'Middle', 'Ring', 'Little'] as const).map((d) =>
        Math.round(
          Math.min(...fingerCapsules(r, side, d).map((c) => clearance(c, thighSurface))) * 1000,
        ),
      )
      return {
        props: [
          seat,
          {
            kind: 'cylinder',
            name: 'thigh-envelope',
            centre: hip.clone().lerp(knee, 0.5),
            axis: femurAxis,
            radius: thighR,
            length: hip.distanceTo(knee) * 0.88,
            color: '#5a4e46',
          },
        ],
        focus: palm.clone().add(V(0, -0.01, 0.02)),
        span: 0.15,
        notes: handNotes(r, side, {
          thighGapMm: gaps.join(','),
        }),
      }
    },
  },
]
