/**
 * Authoring aid for the 90/90 hip switch. Searches the leg, pelvis and spine angles of one stopping
 * position so that, through the real guide pipeline (leaning to the hands, grounding, foot
 * clearing), every region that should rest on the floor does and nothing sinks into it.
 *
 *   npx tsx checks/gravity/solve-ninety.ts end [x0,x1,...]   # the two 90/90 positions
 *   npx tsx checks/gravity/solve-ninety.ts mid [x0,x1,...]   # feet flat and wide, knees up
 *   npx tsx checks/gravity/solve-ninety.ts show end|mid x0,x1,...   # report one pose, no search
 *
 * Prints the best angles, then the measured gaps in mm. The numbers are pasted into hip-leg.ts.
 */
import { Vector3 } from 'three'
import cloud from '../../src/motion/studio/guides/contact-cloud.json'
import { createMovementRig } from '../../src/motion/movementRig'
import { joints } from '../../src/motion/joints'
import { measure } from '../../src/motion/anatomy'
import { bareJoint, centreOfMass, isHandJoint, worldBare } from '../../src/motion/physics/body'
import { lowestHandBone } from '../../src/motion/studio/guides/ground'
import { scores } from '../../src/studio/choreography'
import { forgetGuide, sampleGuideRaw } from '../../src/motion/studio/guides/sampleGuide'
import type { Pose } from '../../src/studio/choreography/types'

const id = 'ninety-ninety' as const
const samples = cloud.map((row: number[], i: number) =>
  Float32Array.from(row, (n, k) => n / 1000 - joints[i][2][k % 3]),
)
const r = createMovementRig()
const toes = (side: 'left' | 'right') =>
  joints.flatMap(([n], i) => (n.startsWith(side) && /Toe/.test(n) ? [i] : []))
const toeIdx = { L: toes('left'), R: toes('right') }
function low(i: number) {
  const m = r.bones[i].matrixWorld.elements,
    a = samples[i]
  let lo = Infinity
  for (let k = 0; k < a.length; k += 3)
    lo = Math.min(lo, m[13] + m[1] * a[k] + m[5] * a[k + 1] + m[9] * a[k + 2])
  return lo
}
const bareBuf = new Float32Array(bareJoint.length * 3)
/** Lowest point of the bare atlas muscle (not the hands): the figure in Anatomy view. */
function bareLow() {
  const w = worldBare(r, bareBuf)
  let lo = Infinity
  for (let i = 0; i < bareJoint.length; i++)
    if (!isHandJoint(bareJoint[i])) lo = Math.min(lo, w[i * 3 + 1])
  return lo
}
/** Margin (m) of the centre of mass inside the hull of the floor contacts; negative when outside. */
function comMargin() {
  const pts: [number, number][] = []
  joints.forEach(([name], i) => {
    if (isHandJoint(i) || /Arm|Forearm|Ulna|Shoulder|Clav/.test(name)) return
    const m = r.bones[i].matrixWorld.elements,
      a = samples[i]
    for (let k = 0; k < a.length; k += 3) {
      const y = m[13] + m[1] * a[k] + m[5] * a[k + 1] + m[9] * a[k + 2]
      if (y < 0.012)
        pts.push([
          m[12] + m[0] * a[k] + m[4] * a[k + 1] + m[8] * a[k + 2],
          m[14] + m[2] * a[k] + m[6] * a[k + 1] + m[10] * a[k + 2],
        ])
    }
  })
  if (pts.length < 3) return -1
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1])
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (list: [number, number][]) => {
    const h: [number, number][] = []
    for (const p of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop()
      h.push(p)
    }
    return h.slice(0, -1)
  }
  const hull = [...half(pts), ...half([...pts].reverse())]
  const c = centreOfMass(r)
  let margin = Infinity
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i],
      b = hull[(i + 1) % hull.length],
      len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    margin = Math.min(margin, ((b[0] - a[0]) * (c.z - a[1]) - (b[1] - a[1]) * (c.x - a[0])) / len)
  }
  return margin
}
const dir = (from: number, to: number) =>
  r.bones[to]
    .getWorldPosition(new Vector3())
    .sub(r.bones[from].getWorldPosition(new Vector3()))
    .normalize()
const at = (i: number) => r.bones[i].getWorldPosition(new Vector3())

/** The pose as the guide's pipeline sees it: sampled, grounded, hands placed. */
function place(pose: Pose) {
  const score = scores[id]
  score.frames = [
    { time: 0, label: 'a', pose },
    { time: 1, label: 'b', pose },
  ]
  forgetGuide(id)
  sampleGuideRaw(r, id, 0, 'left')
  r.root.updateMatrixWorld(true)
  return measure(r)
}
const start = scores[id].frames.map((f) => f.pose)
const base = { end: start[0], mid: start[1] }
const sq = (v: number) => v * v
// Penalty for a gap (m) outside [lo, hi] mm.
const band = (v: number, lo: number, hi: number, w = 1) =>
  w * (sq(Math.max(0, lo / 1000 - v)) + sq(Math.max(0, v - hi / 1000))) * 1e4
const over = (v: number, lo: number, hi: number, w = 0.05) =>
  w * (sq(Math.max(0, lo - v)) + sq(Math.max(0, v - hi)))

// end: front [flex, abd, knee, plantar, rot], back [same], pelvis [tilt, yaw, roll]; spine follows.
const endPose = (x: number[], p0: Pose): Pose => ({
  ...p0,
  leg: [x[0], x[1], x[2], x[3], x[4], 0],
  other: [x[5], x[6], x[7], x[8], x[9], 0],
  pelvis: [x[10], x[11], x[12]],
  spine: [x[13], -(x[18] ?? 0.7) * x[11], -(x[17] ?? 0.8) * x[12] + (x.length === 15 ? x[14] : 0)],
  ...(x.length > 15
    ? { ga: [x[16], 0.012, x[14]] as const, gb: [-x[16], 0.012, x[15]] as const }
    : {}),
})
// mid: both legs [flex, abd, knee, plantar, rot], pelvis tilt, spine flexion.
const midPose = (x: number[], p0: Pose): Pose => ({
  ...p0,
  leg: [x[0], x[1], x[2], x[3], x[4], 0],
  other: [x[0], x[1], x[2], x[3], x[4], 0],
  pelvis: [x[5], 0, 0],
  spine: [x[6], 0, 0],
  ...(x.length > 7 ? { ga: [x[8], 0.012, x[7]] as const, gb: [-x[8], 0.012, x[7]] as const } : {}),
})
// via: the same layout as `end`, judged on the way: seated, legs clear of the floor without being
// carried high, ranges kept, and close to an even step from `target`.
let target: number[] = []
let viaMarks: { end: number[]; mid: number[]; u: number; kLat: number; kRot: number } | undefined
let scaleOf = 1
function evaluate(kind: 'end' | 'mid' | 'via', x: number[], verbose = false) {
  const p = (kind === 'mid' ? midPose : endPose)(x, base[kind === 'via' ? 'mid' : kind])
  if (kind === 'via' && viaMarks) {
    const { end, mid, u, kLat, kRot } = viaMarks
    const hx = end[0] + (mid[0] - end[0]) * u,
      hz = end[1] + (mid[1] - end[1]) * u
    p.ga = [hx, 0.012, hz]
    p.gb = [-hx, 0.012, hz]
    p.spine = [x[13], -kRot * x[11], -kLat * x[12] + (x.length === 15 ? x[14] : 0)]
  }
  const m = place(p)
  const seat = Math.min(low(0), low(12), low(15))
  const g: Record<string, number> = {
    seat,
    ft: low(12),
    fs: low(13),
    ff: low(14),
    bt: low(15),
    bs: low(16),
    bf: low(17),
    toeL: Math.min(...toeIdx.L.map(low)),
    toeR: Math.min(...toeIdx.R.map(low)),
    bare: bareLow(),
    handL: lowestHandBone(r, 1),
    handR: lowestHandBone(r, -1),
  }
  let cost = 0
  if (kind === 'via') {
    cost +=
      band(g.seat, -3, 3, 40) +
      band(g.bare, -9, 8, 1) +
      over(m['L.ankle.plantarflexion'], -30, 50, 0.5) +
      over(m['R.ankle.plantarflexion'], -30, 50, 0.5)
    const legLow = (a: number, b: number, side: 'L' | 'R') =>
      Math.min(low(a), low(b), ...toeIdx[side].map(low))
    cost += band(legLow(13, 14, 'L'), 8, 60, 0.6) + band(legLow(16, 17, 'R'), 8, 60, 0.6)
    for (const side of ['L', 'R']) {
      cost += over(m[side + '.hip.rotation'], -45, 60, 0.3)
      cost += over(m[side + '.hip.abduction'], -30, 50, 0.3)
      cost += over(m[side + '.hip.flexion'], -20, 135, 0.3)
      cost += over(m[side + '.knee.flexion'], 80, 125, 0.3)
    }
    {
      const mg = comMargin()
      cost += sq(Math.max(0, 0.03 - mg)) * 1e4 * 30
      g.margin = mg
    }
    cost += over(x[12], -25, 22, 4) + over(x[11], -35, 35, 1) + over(x[10], -20, 14, 1)
    // Stay near an even step, so the move is not bent for nothing.
    cost += x.reduce((sum, v, i) => sum + sq((v - target[i]) / 12), 0) * scaleOf
    if (verbose) return { cost, g, m, extra: {} }
  } else if (kind === 'end') {
    // Sit bones, front thigh and shin, back thigh and shin lie on the floor; none sinks.
    cost += band(g.seat, -3, 6, 2)
    cost += band(g.ft, -3, 8) + band(g.bt, -3, 8)
    cost += band(g.fs, -3, 8) + band(g.bs, -3, 8)
    cost += band(g.ff, -4, 30, 0.3) + band(g.bf, -4, 30, 0.3)
    if (x.length > 15) {
      cost += band(g.handL, -2, 10, 3) + band(g.handR, -2, 10, 3)
      cost += over(m['L.wrist.extension'], -80, 74, 3) + over(m['R.wrist.extension'], -80, 74, 3)
    }
    cost += over(m['trunk.flexion'], -22, 14, 2)
    cost +=
      x.length > 15
        ? over(x[14], -0.35, 0.05, 50) + over(x[15], -0.35, 0.05, 50) + over(x[16], 0.18, 0.3, 2000)
        : 0
    for (const side of ['L', 'R']) {
      cost += over(m[side + '.hip.rotation'], -42, 58)
      cost += over(m[side + '.hip.abduction'], -30, 47, 4)
      cost += over(m[side + '.hip.flexion'], -20, 125)
      cost += over(m[side + '.knee.flexion'], 80, 105, 0.5)
    }
    cost += over(x[11], -35, 35, 0.2) + over(x[12], -16, 16, 3) + over(x[10], -14, 14, 0.2)
    const fth = dir(12, 13),
      fsh = dir(13, 14),
      bth = dir(15, 16),
      bsh = dir(16, 17)
    // Front thigh forward, front shin across to the right; back thigh out to the right, back shin
    // behind.
    cost += 3 * sq(1 - fth.z) + 1.5 * (fsh.x + 0.65 < 0 ? 0 : sq(fsh.x + 0.65))
    cost += 3 * sq(1 - -bth.x) + 0.75 * sq(1 - -bsh.z)
    if (verbose)
      return {
        cost,
        g,
        m,
        extra: {
          fth,
          fsh,
          bth,
          bsh,
          shL: at(6),
          shR: at(9),
          hdL: at(8),
          hdR: at(11),
          root: r.root.position.clone(),
        },
      }
  } else {
    cost += band(g.seat, -3, 3, 25) + band(g.bare, -9, 6, 1)
    if (x.length > 7) {
      cost += band(g.handL, -2, 10, 3) + band(g.handR, -2, 10, 3)
      cost += over(m['L.wrist.extension'], -80, 74, 3) + over(m['R.wrist.extension'], -80, 74, 3)
    }
    cost += over(x[5] + x[6], -24, 5, 0.3)
    cost += x.length > 7 ? over(x[7], -0.4, 0.05, 50) + over(x[8], 0.16, 0.3, 50) : 0
    for (const k of ['ff', 'bf', 'toeL', 'toeR']) cost += band(g[k], -3, 6)
    cost += over(m['L.hip.rotation'], -8, 8, 0.2) + over(m['L.knee.flexion'], 95, 125, 0.3)
    cost += over(m['L.hip.flexion'], 70, Number(process.env.MAXFLEX ?? 125), 0.5)
    cost += over(m['L.hip.abduction'], 20, 45, 0.1)
    // Feet wider than the shoulders, each knee over its foot.
    const ankle = at(14),
      knee = at(13)
    cost += over(ankle.x, 0.24, 0.34, 40) + over(knee.x - ankle.x, -0.08, 0.08, 40)
    // Trunk upright or leaning back a little (flexion is negative backwards).
    cost += over(x[5], -20, 10, 4) + over(x[6], -35, 6, 0.1)
    if (verbose) return { cost, g, m, extra: { ankle, knee } }
  }
  return cost
}
function nm(kind: 'end' | 'mid' | 'via', x0: number[], step: number[], iters: number) {
  const f = (x: number[]) => evaluate(kind, x) as number
  const n = x0.length
  let pts = [x0, ...x0.map((_, i) => x0.map((v, j) => (j === i ? v + step[i] : v)))]
  let fs = pts.map(f)
  for (let it = 0; it < iters; it++) {
    const order = fs.map((_, i) => i).sort((a, b) => fs[a] - fs[b])
    pts = order.map((i) => pts[i])
    fs = order.map((i) => fs[i])
    const c = pts[0].map((_, j) => pts.slice(0, n).reduce((s, p) => s + p[j], 0) / n)
    const mix = (t: number) => c.map((v, j) => v + t * (pts[n][j] - v))
    const refl = mix(-1),
      fr = f(refl)
    if (fr < fs[0]) {
      const ex = mix(-2),
        fe = f(ex)
      if (fe < fr) [pts[n], fs[n]] = [ex, fe]
      else [pts[n], fs[n]] = [refl, fr]
    } else if (fr < fs[n - 1]) [pts[n], fs[n]] = [refl, fr]
    else {
      const con = mix(fr < fs[n] ? -0.5 : 0.5),
        fc = f(con)
      if (fc < Math.min(fr, fs[n])) [pts[n], fs[n]] = [con, fc]
      else
        for (let i = 1; i <= n; i++) {
          pts[i] = pts[i].map((v, j) => pts[0][j] + 0.5 * (v - pts[0][j]))
          fs[i] = f(pts[i])
        }
    }
  }
  const best = fs.indexOf(Math.min(...fs))
  return { x: pts[best], f: fs[best] }
}
const [kindArg, ...rest] = process.argv.slice(2)
if (kindArg === 'refine') {
  // npx tsx solve-ninety.ts refine x0(14) : one more waypoint, near x0 (e.g. the mean of two).
  const x0 = [...rest[0].split(',').map(Number).slice(0, 14), 0]
  target = x0
  scaleOf = 0.02
  let best = { x: x0, f: Infinity }
  for (let round = 0; round < 3; round++) {
    const res = nm(
      'via',
      best.x,
      x0.map(() => 4),
      Number(process.env.ITERS ?? 25),
    )
    if (res.f < best.f) best = res
  }
  const v = evaluate('via', best.x, true) as any
  console.log(
    'refined',
    best.x.map((n) => +n.toFixed(1)).join(','),
    'cost',
    v.cost.toFixed(3),
    'gaps',
    JSON.stringify(
      Object.fromEntries(
        Object.entries(v.g).map(([k, q]) => [k, +((q as number) * 1000).toFixed(0)]),
      ),
    ),
  )
  process.exit(0)
}
if (kindArg === 'via') {
  // npx tsx solve-ninety.ts via endX midX N : N waypoints from the end vector to the mid vector.
  const endX = rest[0].split(',').map(Number).slice(0, 19),
    midLeg = rest[1].split(',').map(Number),
    N = Number(rest[2] ?? 3)
  // The mid in the end layout: both legs, pelvis tilt only, spine flexion.
  const midX = [...midLeg.slice(0, 5), ...midLeg.slice(0, 5), midLeg[5], 0, 0, midLeg[6], 0]
  const marks = { end: [endX[16], endX[14]], mid: [midLeg[8], midLeg[7]] }
  if (endX.length <= 14) target = []
  let prev = [...endX.slice(0, 14), 0]
  const out: number[][] = []
  for (let k = 1; k <= N; k++) {
    const u = k / (N + 1)
    // The even step from the last waypoint toward the mid.
    target = prev.map((v, i) => v + (midX[i] - v) / (N + 2 - k))
    viaMarks = endX.length > 14 ? { ...marks, u, kLat: endX[17], kRot: endX[18] } : undefined
    scaleOf = 0.02
    let x = target,
      best = { x, f: Infinity }
    for (let round = 0; round < 3; round++) {
      const res = nm(
        'via',
        x,
        x.map(() => 5),
        Number(process.env.ITERS ?? 60),
      )
      if (res.f < best.f) best = res
      x = best.x
    }
    out.push(best.x)
    prev = best.x
    const v = evaluate('via', best.x, true) as any
    console.log(
      'via',
      k,
      u.toFixed(2),
      best.x.map((n) => +n.toFixed(3)).join(','),
      'cost',
      v.cost.toFixed(3),
    )
    console.log(
      '   gaps mm',
      Object.entries(v.g)
        .map(([k, g]) => `${k} ${((g as number) * 1000).toFixed(0)}`)
        .join(' '),
      '| L hip',
      ['flexion', 'abduction', 'rotation'].map((n) => v.m['L.hip.' + n].toFixed(0)).join('/'),
      'R hip',
      ['flexion', 'abduction', 'rotation'].map((n) => v.m['R.hip.' + n].toFixed(0)).join('/'),
      'knees',
      v.m['L.knee.flexion'].toFixed(0),
      v.m['R.knee.flexion'].toFixed(0),
    )
  }
  console.log(JSON.stringify(out.map((x) => x.map((n) => +n.toFixed(3)))))
  process.exit(0)
}
const show = kindArg === 'show'
const kind = (show ? rest[0] : kindArg) as 'end' | 'mid'
const xArg = show ? rest[1] : rest[0]
const fromPose = (): number[] => {
  const p = base[kind]
  if (kind === 'end')
    return [
      ...[0, 1, 2, 3, 4].map((i) => p.leg![i] ?? 0),
      ...[0, 1, 2, 3, 4].map((i) => p.other![i] ?? 0),
      p.pelvis![0],
      p.pelvis![1],
      p.pelvis![2],
      p.spine![0],
    ]
  return [...[0, 1, 2, 3, 4].map((i) => p.leg![i] ?? 0), p.pelvis![0], p.spine![0]]
}
let x = xArg ? xArg.split(',').map(Number) : fromPose()
if (!show) {
  let best = { x, f: Infinity }
  for (let k = 0; k < 4; k++) {
    const res = nm(
      kind,
      x,
      x.map((_, i) =>
        kind === 'mid'
          ? i >= 7
            ? 0.04
            : 3 + 2 * (3 - k)
          : i >= 17
            ? 0.15
            : i >= 14
              ? 0.04
              : 3 + 2 * (3 - k),
      ),
      Number(process.env.ITERS ?? 250),
    )
    if (res.f < best.f) best = res
    x = best.x
    console.log('round', k, best.x.map((v) => +v.toFixed(3)).join(','), 'cost', best.f.toFixed(3))
  }
  x = best.x
}
const v = evaluate(kind, x, true) as any
console.log(x.map((n) => +n.toFixed(3)).join(','), 'cost', v.cost.toFixed(3))
console.log(
  'gaps mm',
  Object.entries(v.g)
    .map(([k, g]) => `${k} ${((g as number) * 1000).toFixed(0)}`)
    .join(' '),
)
for (const k of [
  'L.hip.flexion',
  'L.hip.abduction',
  'L.hip.rotation',
  'L.knee.flexion',
  'R.hip.flexion',
  'R.hip.abduction',
  'R.hip.rotation',
  'R.knee.flexion',
  'trunk.flexion',
])
  console.log(k, v.m[k].toFixed(0))
for (const [k, val] of Object.entries(v.extra))
  console.log(
    k,
    (val as Vector3).toArray().map((a) => a.toFixed(2)),
  )
