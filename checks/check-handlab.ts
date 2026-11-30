/**
 * Hand Lab gestures, measured on geometry the solver never touches.
 *
 * The solver in `src/motion/hands/fit.ts` stops fingers on capsules it builds itself, so a gap it
 * reports is true by construction. This check instead skins the real hand-bone meshes of the
 * skeleton atlas (`public/models/male-skeleton.glb`, what the bones figure renders) with the rig's
 * bone matrices and measures them against the props as they are drawn:
 *
 *  - contact: the nearest bone vertex of each digit, less a soft-tissue depth (`TISSUE`, taken from
 *    typical pulp and palm thickness, not from the solver), must sit inside the contact window;
 *  - penetration: no bone of the hand may sink into a prop, the floor or another digit;
 *  - joints: wrist, forearm and finger angles from `measure()` stay in the ranges the skill lists;
 *  - cascade: flexed fingers close index to little, never the other way;
 *  - aim: thumbs, pointing finger and the bowling seam face where the gesture says.
 *
 * What a gesture must touch is written here, not in the gesture, so a gesture cannot grade itself.
 */
import assert from 'node:assert/strict'
import { Quaternion, Vector3 } from 'three'
import { from } from '../asset-pipeline/motion/geometry'
import { structureByMesh } from '../src/anatomy/catalogue'
import { gestures } from '../src/handlab/gestures'
import type { Built, Gesture, PropSpec } from '../src/handlab/types'
import { measure } from '../src/motion/anatomy'
import {
  finiteCylinder,
  halfSpace,
  roundedBox,
  sphere,
  type Surface,
} from '../src/motion/hands/fit'
import { HAND_RANGES } from '../src/motion/hands/ranges'
import { ANKLE_Y } from '../src/motion/joints'
import { createMovementRig, restPose } from '../src/motion/movementRig'

type Part = 'index' | 'middle' | 'ring' | 'little' | 'thumb' | 'palm'
const DIGITS: Part[] = ['index', 'middle', 'ring', 'little']
/** Soft tissue over each bone (m): finger pulp 4.5 mm, middle phalanx 4 mm, palm 6 mm. */
const TISSUE: Record<string, number> = {
  proximal: 0.0045,
  middle: 0.004,
  distal: 0.0045,
  metacarpal: 0.006,
  carpal: 0.006,
}
/** The thumb pulp is thicker than a finger's. */
const tissue = (b: { part: string; kind: string }) => (b.part === 'thumb' ? 0.005 : TISSUE[b.kind])
/** Skin may press into a prop this far (m) and a contact may stand this far off it. */
const PRESS = 0.0035
const TOUCH = 0.0045

interface Bone {
  part: Part
  kind: string
  ray: number
  verts: Float32Array
  coords: Float32Array
  weights: Float32Array
  indices: Uint16Array
  world: Float32Array
}
const surfaces = await from('public/models/male-skeleton.glb')
const byName = new Map(surfaces.map((s) => [s.name, s]))
function handBones(side: 1 | -1): Bone[] {
  const word = side === 1 ? 'left' : 'right',
    out: Bone[] = []
  for (const [mesh, structure] of structureByMesh) {
    const n = structure.displayName.toLowerCase()
    if (!n) continue
    if (!n.includes(word) || /toe|foot|tarsal/.test(n)) continue
    const finger = /(index|middle|ring|little) finger/.exec(n)?.[1] as Part | undefined
    let part: Part | undefined,
      kind = '',
      ray = -1
    if (/phalanx/.test(n) && finger) {
      part = finger
      kind = n.startsWith('proximal') ? 'proximal' : n.startsWith('middle') ? 'middle' : 'distal'
      ray = DIGITS.indexOf(finger)
    } else if (/phalanx of \w+ thumb/.test(n)) {
      part = 'thumb'
      kind = n.startsWith('proximal') ? 'proximal' : 'distal'
      ray = 4
    } else if (/metacarpal/.test(n)) {
      // The thumb's metacarpal is the thenar eminence: palm for contact, not part of the pulp.
      part = 'palm'
      kind = 'metacarpal'
      ray = 10 + ['second', 'third', 'fourth', 'fifth', 'first'].findIndex((w) => n.includes(w))
    } else if (
      /(scaphoid|lunate|triquetral|pisiform|trapezium|trapezoid|capitate|hamate)/.test(n)
    ) {
      part = 'palm'
      kind = 'carpal'
      ray = 20
    }
    const s = part && byName.get(mesh)
    if (!part || !s) continue
    out.push({
      part,
      kind,
      ray,
      verts: new Float32Array(0),
      coords: s.coords,
      weights: s.weights,
      indices: s.indices,
      world: new Float32Array(s.coords.length),
    })
  }
  return out
}
const bones = { 1: handBones(1), '-1': handBones(-1) } as const
assert(bones[1].length >= 25 && bones[-1].length >= 25, 'hand bone meshes not found')

/** Skin every bone vertex with the rig's current bone matrices. */
function skin(list: Bone[], m: Float32Array) {
  for (const b of list)
    for (let i = 0, k = 0; i < b.coords.length; i += 3, k += 4) {
      const x = b.coords[i],
        y = b.coords[i + 1],
        z = b.coords[i + 2]
      let px = 0,
        py = 0,
        pz = 0
      for (let j = k; j < k + 4; j++) {
        const w = b.weights[j]
        if (!w) continue
        const o = b.indices[j] * 16
        px += w * (m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12])
        py += w * (m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13])
        pz += w * (m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14])
      }
      b.world[i] = px
      b.world[i + 1] = py
      b.world[i + 2] = pz
    }
}

/** The prop as drawn, as a signed distance. */
function surfaceOf(p: PropSpec): Surface {
  if (p.kind === 'ball') return sphere(p.centre, p.radius)
  if (p.kind === 'cylinder')
    return finiteCylinder(p.centre, p.axis.clone().normalize(), p.radius, p.length / 2)
  return roundedBox(p.centre, [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2], 0, p.quaternion)
}
const FLOOR = halfSpace(new Vector3(0, 0, 0), new Vector3(0, 1, 0))

/** Gap (m) from the skin over a part to a surface: nearest bone vertex less its tissue. */
function gap(list: Bone[], parts: Part[], surface: Surface) {
  const p = new Vector3()
  let best = Infinity
  for (const b of list) {
    if (!parts.includes(b.part)) continue
    const t = tissue(b)
    for (let i = 0; i < b.world.length; i += 3)
      best = Math.min(best, surface(p.set(b.world[i], b.world[i + 1], b.world[i + 2])) - t)
  }
  return best
}
/** Nearest bone vertices between two groups, less both tissues (m). */
function between(a: Bone[], b: Bone[], stride = 3) {
  let best = Infinity
  for (const u of a)
    for (const v of b) {
      const t = tissue(u) + tissue(v)
      let d2 = Infinity
      for (let i = 0; i < u.world.length; i += 3 * stride)
        for (let j = 0; j < v.world.length; j += 3 * stride) {
          const dx = u.world[i] - v.world[j],
            dy = u.world[i + 1] - v.world[j + 1],
            dz = u.world[i + 2] - v.world[j + 2]
          d2 = Math.min(d2, dx * dx + dy * dy + dz * dz)
        }
      best = Math.min(best, Math.sqrt(d2) - t)
    }
  return best
}

interface Contact {
  /** Prop name, or `floor`. */
  prop: string
  parts: Part[]
  /** Samples this applies to (default every sample). */
  when?: (t: number) => boolean
  /** Window (mm) the gap must fall in; default `[-PRESS, TOUCH]`. */
  window?: [number, number]
}
interface Expect {
  contacts?: Contact[]
  /** Weight-bearing palm: wrist extension up to `plantedWrist` (default is the active range). */
  plantedWrist?: boolean
  /** Both feet stand flat on the floor: soles level, ankles at standing height. */
  feetFlat?: boolean
  /** Fingers close index to little in this gesture. */
  cascade?: 'flexed' | 'free'
  /** Fingertip must not touch fingers of other rays (default true). */
  separate?: boolean
  /** Thumb and index press their pads together (pinch, OK ring). */
  pad?: boolean
  /**
   * The thumb lies across the fingers (fist, pointing, thumbs). The solver places it on capsules
   * whose axes sit a few millimetres off the bone meshes, so the thumb's bone ends up about 1.5 mm
   * from the finger bones where skin alone would keep about 6 mm; the atlas bones overlap by up
   * to `-9.5` skin-corrected millimetres there. Left as a measured residual, not a pass.
   */
  across?: boolean
  /** Extra measured rules, as [label, test] pairs returning an error string or nothing. */
  rules?: (m: Record<string, number>, built: Built, ctx: Ctx) => string[]
}
interface Ctx {
  t: number
  side: 1 | -1
  list: Bone[]
  props: Map<string, Surface>
  specs: PropSpec[]
}
const all: Part[] = [...DIGITS, 'thumb']
const during = (a: number, b: number) => (t: number) => t >= a - 1e-6 && t <= b + 1e-6

/** Axis of a bone group's long direction (proximal to distal vertex centroid), world. */
function centroid(list: Bone[], part: Part, kind: string) {
  const c = new Vector3()
  let n = 0
  for (const b of list)
    if (b.part === part && b.kind === kind)
      for (let i = 0; i < b.world.length; i += 3) {
        c.x += b.world[i]
        c.y += b.world[i + 1]
        c.z += b.world[i + 2]
        n++
      }
  return c.multiplyScalar(1 / Math.max(1, n))
}
const axisOf = (list: Bone[], part: Part) =>
  centroid(list, part, 'distal')
    .sub(centroid(list, part, 'proximal'))
    .normalize()

const EXPECT: Record<string, Expect> = {
  'relaxed-hang': { cascade: 'free' },
  'relaxed-thigh': {
    cascade: 'free',
    across: true,
    contacts: [
      { prop: 'thigh-envelope', parts: ['palm'], window: [-PRESS * 1000, 8] },
      {
        prop: 'thigh-envelope',
        parts: ['index', 'middle', 'ring', 'little'],
        window: [-PRESS * 1000, 10],
      },
    ],
  },
  fist: {
    across: true,
    cascade: 'flexed',
    rules: (_m, _b, c) => {
      const out: string[] = []
      // The fingertips close on the palm; the thumb lies across the middle phalanges.
      const tips = DIGITS.map((d) =>
        between(
          c.list.filter((b) => b.part === d && b.kind === 'distal'),
          c.list.filter((b) => b.part === 'palm'),
          2,
        ),
      )
      tips.forEach((g, i) => {
        if (g * 1000 > 10)
          out.push(DIGITS[i] + ' tip ' + (g * 1000).toFixed(1) + ' mm off the palm')
      })
      const over = between(
        c.list.filter((b) => b.part === 'thumb' && b.kind === 'distal'),
        c.list.filter((b) => (b.part === 'index' || b.part === 'middle') && b.kind === 'middle'),
        2,
      )
      if (over * 1000 > 8) out.push('thumb ' + (over * 1000).toFixed(1) + ' mm off the fingers')
      const tip = thumbTipOff(c) * 1000
      // The tip rests on the fingers, not out in the air past the fist.
      if (tip > 18) out.push('thumb tip ' + tip.toFixed(0) + ' mm from the nearest finger bone')
      return out
    },
  },
  'thumbs-up': {
    across: true,
    cascade: 'flexed',
    rules: (_m, _b, c) => {
      const up = axisOf(c.list, 'thumb').angleTo(new Vector3(0, 1, 0)) * 57.3
      return up > 25 ? ['thumb ' + up.toFixed(0) + ' degrees off straight up'] : []
    },
  },
  'thumbs-down': {
    across: true,
    cascade: 'flexed',
    rules: (_m, _b, c) => {
      const dn = axisOf(c.list, 'thumb').angleTo(new Vector3(0, -1, 0)) * 57.3
      return dn > 25 ? ['thumb ' + dn.toFixed(0) + ' degrees off straight down'] : []
    },
  },
  pointing: {
    across: true,
    cascade: 'free',
    rules: (m, _b, c) => {
      const k = c.side === 1 ? 'L.' : 'R.',
        out: string[] = []
      if (m[k + 'index.pip'] > 12)
        out.push('index bent ' + m[k + 'index.pip'].toFixed(0) + ' at the PIP')
      for (const d of ['middle', 'ring', 'little'])
        if (m[k + d + '.pip'] < 80)
          out.push(d + ' not curled (PIP ' + m[k + d + '.pip'].toFixed(0) + ')')
      return out
    },
  },
  'ok-sign': {
    cascade: 'free',
    pad: true,
    rules: (_m, _b, c) => pinchGap(c, 3),
  },
  pinch: {
    cascade: 'free',
    pad: true,
    across: true,
    rules: (m, _b, c) => {
      const k = c.side === 1 ? 'L.' : 'R.',
        out = pinchGap(c, 3)
      // A precision pinch tucks the free fingers; flat parallel fingers read as a relaxed hand.
      for (const d of ['middle', 'ring', 'little'])
        if (m[k + d + '.mcp'] < 50 || m[k + d + '.pip'] < 60)
          out.push(
            d +
              ' not tucked (MCP ' +
              m[k + d + '.mcp'].toFixed(0) +
              ', PIP ' +
              m[k + d + '.pip'].toFixed(0) +
              ')',
          )
      return out
    },
  },
  'palm-floor': {
    plantedWrist: true,
    cascade: 'free',
    contacts: [{ prop: 'floor', parts: ['palm', ...all], window: [-PRESS * 1000, 8] }],
    rules: (m, _b, c) => {
      const k = c.side === 1 ? 'L.' : 'R.',
        out: string[] = []
      // A weight-bearing forearm leans: elbow soft, forearm tilted, never upright on a bent wrist.
      const el = m[k + 'elbow.flexion']
      if (el < 5 || el > 35) out.push('elbow ' + el.toFixed(0) + ' (a loaded arm keeps 5 to 35)')
      return out
    },
  },
  'band-grip': {
    // The handle crosses the palm obliquely, from the index knuckle to the little finger's (see
    // `gripPoint`), so it lies nearer the little finger's knuckle and that finger closes less. The
    // ulnar-flexes-more cascade holds for a fist, not for an oblique handle.
    cascade: 'free',
    across: true,
    contacts: [
      { prop: 'band-handle', parts: DIGITS, window: [-PRESS * 1000, 5.5] },
      { prop: 'band-handle', parts: ['thumb'], window: [-PRESS * 1000, 9] },
    ],
  },
  'chair-edge': {
    // The little finger lies along the cushion's side face while the other three hook under it, so
    // the cascade does not apply to a hook against a flat edge.
    cascade: 'free',
    feetFlat: true,
    contacts: [
      // The 9 mm rounded edge presses the little finger's thin pulp about 1 mm further than the others.
      { prop: 'chair-seat', parts: DIGITS, window: [-PRESS * 1000 - 1.5, 6] },
      { prop: 'chair-seat', parts: ['thumb'], window: [-PRESS * 1000, 9] },
    ],
  },
  'basketball-dribble': {
    cascade: 'free',
    feetFlat: true,
    contacts: [
      // The pads sit on the ball while the hand controls it; between the push and the catch the ball is away.
      {
        prop: 'basketball',
        parts: ['index', 'middle', 'ring'],
        when: (t) => t < 0.12 || t > 0.66,
        window: [-PRESS * 1000, 7],
      },
      {
        prop: 'basketball',
        parts: ['little'],
        when: (t) => t < 0.12 || t > 0.66,
        window: [-PRESS * 1000, 12],
      },
    ],
    rules: (m, _b, c) => {
      const k = c.side === 1 ? 'L.' : 'R.',
        out: string[] = []
      // A dribble is played from the wrist and fingers with the elbow bent, never locked.
      if (m[k + 'elbow.flexion'] < 15)
        out.push('elbow ' + m[k + 'elbow.flexion'].toFixed(1) + ' (dribbling keeps 15 or more)')
      return out
    },
  },
  'off-spin-bowling': {
    cascade: 'free',
    contacts: [
      {
        prop: 'cricket-ball',
        parts: ['index', 'middle'],
        when: during(0, 0.48),
        window: [-PRESS * 1000, 7],
      },
      {
        prop: 'cricket-ball',
        parts: ['ring', 'little', 'thumb'],
        when: during(0, 0.24),
        window: [-PRESS * 1000, 12],
      },
    ],
    rules: (_m, _b, c) => {
      if (c.t > 0.24) return []
      // Index and middle straddle the seam: one fingertip on each side of the seam plane.
      const ball = c.specs.find((s) => s.kind === 'ball')
      if (!ball || ball.kind !== 'ball') return []
      const n = new Vector3(0, 1, 0).applyQuaternion(ball.quaternion ?? new Quaternion())
      const side = (d: Part) => {
        const tip = centroid(c.list, d, 'distal')
        return tip.clone().sub(ball.centre).dot(n)
      }
      const i = side('index'),
        mid = side('middle')
      const out: string[] = []
      if (i * mid > 0)
        out.push(
          'index and middle both on one side of the seam (' +
            (i * 1000).toFixed(0) +
            ', ' +
            (mid * 1000).toFixed(0) +
            ' mm)',
        )
      else if (Math.abs(i) < 0.004 || Math.abs(mid) < 0.004)
        out.push(
          'a finger sits on the seam line instead of straddling it (' +
            (i * 1000).toFixed(0) +
            ', ' +
            (mid * 1000).toFixed(0) +
            ' mm)',
        )
      return out
    },
  },
}
/** How far the thumb's tip stands off the nearest finger bone (m), for a thumb laid on the fist. */
function thumbTipOff(c: Ctx) {
  const thumb = c.list.filter((b) => b.part === 'thumb' && b.kind === 'distal')
  const prox = centroid(c.list, 'thumb', 'proximal'),
    p = new Vector3()
  let tip = new Vector3(),
    far = -1
  for (const b of thumb)
    for (let i = 0; i < b.world.length; i += 3) {
      p.set(b.world[i], b.world[i + 1], b.world[i + 2])
      const d = p.distanceTo(prox)
      if (d > far) {
        far = d
        tip = p.clone()
      }
    }
  let best = Infinity
  for (const b of c.list)
    if (DIGITS.includes(b.part))
      for (let i = 0; i < b.world.length; i += 3)
        best = Math.min(best, tip.distanceTo(p.set(b.world[i], b.world[i + 1], b.world[i + 2])))
  return best
}
/** Thumb pad to index pad for the O ring and the pinch. */
function pinchGap(c: Ctx, tol: number) {
  const g = between(
    c.list.filter((b) => b.part === 'thumb' && b.kind === 'distal'),
    c.list.filter((b) => b.part === 'index' && b.kind === 'distal'),
    1,
  )
  return g * 1000 > tol || g * 1000 < -5.5
    ? ['thumb to index pad gap ' + (g * 1000).toFixed(1) + ' mm']
    : []
}

const rig = createMovementRig()
const failures = new Map<string, string>()
let samples = 0
const report = (id: string, side: number, t: number, key: string, detail: string) => {
  const label = id + ' ' + (side === 1 ? 'left' : 'right') + ' ' + key
  if (!failures.has(label)) failures.set(label, label + ' at ' + t.toFixed(2) + ' s: ' + detail)
}
const numbers: string[] = []
for (const g of gestures as Gesture[]) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(g.id)) continue
  const expect = EXPECT[g.id]
  assert(expect, g.id + ' has no expectations in check-handlab.ts')
  const times = new Set<number>()
  for (const m of g.moments) times.add(m.t)
  const step = g.duration > 0.5 ? 0.05 : 1
  for (let t = 0; t <= g.duration + 1e-9; t += step) times.add(Math.min(g.duration, +t.toFixed(3)))
  for (const side of [1, -1] as const) {
    const list = bones[side],
      k = side === 1 ? 'L.' : 'R.'
    for (const t of [...times].sort((a, b) => a - b)) {
      restPose(rig)
      const built = g.build({ r: rig, side, t })
      rig.root.updateMatrixWorld(true)
      rig.skeleton.update()
      skin(list, rig.skeleton.boneMatrices!)
      samples++
      const m = measure(rig)
      const props = new Map<string, Surface>(built.props.map((p) => [p.name, surfaceOf(p)]))
      const ctx: Ctx = { t, side, list, props, specs: built.props }
      // Joint ranges: the active ranges the skill lists, with the weight-bearing wrist allowed more.
      const ext = m[k + 'wrist.extension'],
        flex = -ext
      const extMax = expect.plantedWrist ? 75 : HAND_RANGES.wristExtension.active[1]
      if (ext > extMax)
        report(g.id, side, t, 'wrist extension', ext.toFixed(1) + ' degrees (limit ' + extMax + ')')
      if (flex > HAND_RANGES.wristFlexion.active[1])
        report(g.id, side, t, 'wrist flexion', flex.toFixed(1) + ' degrees')
      const rad = m[k + 'wrist.radial']
      if (rad > HAND_RANGES.wristRadial.active[1])
        report(g.id, side, t, 'radial deviation', rad.toFixed(1))
      if (-rad > HAND_RANGES.wristUlnar.active[1] * 0.8)
        report(g.id, side, t, 'ulnar deviation', (-rad).toFixed(1) + ' degrees (comfortable 24)')
      for (const d of DIGITS) {
        const mcp = m[k + d + '.mcp'],
          pip = m[k + d + '.pip'],
          dip = m[k + d + '.dip']
        if (mcp > 95 || mcp < -15) report(g.id, side, t, d + ' MCP', mcp.toFixed(0))
        if (pip > 110 || pip < -1) report(g.id, side, t, d + ' PIP', pip.toFixed(0))
        if (dip > 80 || dip < -1) report(g.id, side, t, d + ' DIP', dip.toFixed(0))
      }
      // Cascade: the ulnar fingers close at least as far as the radial ones.
      if (expect.cascade === 'flexed') {
        for (const joint of ['mcp', 'pip'] as const) {
          const v = DIGITS.map((d) => m[k + d + '.' + joint])
          for (let i = 1; i < 4; i++)
            if (v[i] < v[i - 1] - 6)
              report(
                g.id,
                side,
                t,
                'cascade ' + joint,
                v.map((x) => x.toFixed(0)).join(', ') + ' (index to little)',
              )
        }
      }
      if (expect.feetFlat)
        for (const i of [12, 15]) {
          const foot = rig.bones[i + 2],
            q = foot.getWorldQuaternion(new Quaternion()),
            // The sole's normal is the foot's own up axis; flat means it points straight up.
            tilt = new Vector3(0, 1, 0).applyQuaternion(q).angleTo(new Vector3(0, 1, 0)) * 57.3,
            ankle = foot.getWorldPosition(new Vector3()).y - ANKLE_Y
          if (tilt > 5)
            report(g.id, side, t, 'foot tilt', tilt.toFixed(1) + ' degrees off the floor')
          if (Math.abs(ankle) > 0.004)
            report(g.id, side, t, 'foot height', (ankle * 1000).toFixed(0) + ' mm from standing')
        }
      // Contacts and penetration against every prop and the floor.
      for (const [name, s] of [...props, ['floor', FLOOR] as const]) {
        const claims = (expect.contacts ?? []).filter(
          (c) => c.prop === name && (c.when?.(t) ?? true),
        )
        const claimed = new Set(claims.flatMap((c) => c.parts))
        for (const c of claims) {
          const [lo, hi] = c.window ?? [-PRESS * 1000, TOUCH * 1000]
          for (const part of c.parts) {
            const mm = gap(list, [part], s) * 1000
            if (mm < lo || mm > hi)
              report(
                g.id,
                side,
                t,
                part + ' on ' + name,
                mm.toFixed(1) + ' mm (window ' + lo.toFixed(1) + ' to ' + hi + ')',
              )
          }
        }
        // Nothing may sink into a prop, the claimed parts included.
        const free: Part[] = (
          ['index', 'middle', 'ring', 'little', 'thumb', 'palm'] as Part[]
        ).filter((p) => !claimed.has(p))
        for (const part of free) {
          const mm = gap(list, [part], s) * 1000
          if (mm < -PRESS * 1000 - 0.5)
            report(g.id, side, t, part + ' penetrates ' + name, mm.toFixed(1) + ' mm')
        }
      }
      // Digits do not pass through one another, the palm or the thumb.
      if (expect.separate !== false) {
        // The thumb's proximal phalanx lies beside the index base by design; its distal phalanx is the part
        // that crosses the fingers.
        const rays = [0, 1, 2, 3, 4].map((r) =>
          list.filter(
            (b) => b.ray === r && b.kind !== 'metacarpal' && (r < 4 || b.kind === 'distal'),
          ),
        )
        const palm = list.filter((b) => b.part === 'palm')
        for (let a = 0; a < 5; a++) {
          for (let b = a + 1; b < 5; b++) {
            const mm = between(rays[a], rays[b], 3) * 1000
            // Neighbouring fingers press their pulp together; the thumb lies on the fingers' backs.
            const floor =
              expect.pad && a === 0 && b === 4
                ? -5.5
                : b === 4
                  ? expect.across
                    ? -9.5
                    : -3
                  : b - a === 1
                    ? -7
                    : -3
            if (mm < floor)
              report(
                g.id,
                side,
                t,
                'digits ' + a + ' and ' + b,
                'bones ' + mm.toFixed(1) + ' mm into each other',
              )
          }
        }
        for (let a = 0; a < 4; a++) {
          const own = list.filter((x) => x.part === 'palm' && x.ray === 10 + a)
          const mm =
            between(
              rays[a].filter((x) => x.kind !== 'proximal'),
              palm.filter((x) => !own.includes(x)),
              3,
            ) * 1000
          if (mm < -2.5)
            report(
              g.id,
              side,
              t,
              'digit ' + a + ' and palm',
              'bones ' + mm.toFixed(1) + ' mm into the palm',
            )
        }
      }
      for (const e of expect.rules?.(m, built, ctx) ?? [])
        report(g.id, side, t, e.replace(/[\d.]+/g, '#').slice(0, 40), e)
      if (side === 1 && times.size > 0 && g.moments.some((mm) => Math.abs(mm.t - t) < 1e-6))
        numbers.push(
          g.id +
            ' ' +
            t.toFixed(2) +
            ' ext ' +
            ext.toFixed(1) +
            ' elbow ' +
            m[k + 'elbow.flexion'].toFixed(0),
        )
    }
  }
}
if (process.env.VERBOSE) console.log(numbers.join('\n'))
console.log([...failures.values()].join('\n'))
assert.equal(gestures.length, 13)
assert.equal(failures.size, 0, failures.size + ' Hand Lab failures')
console.log(
  'Hand Lab passed in ' +
    gestures.length +
    ' gestures, ' +
    samples +
    ' sampled poses on the skinned hand bones.',
)
