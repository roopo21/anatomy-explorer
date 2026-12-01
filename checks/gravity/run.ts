/**
 * npm run test:gravity: an independent physics and gravity test of every guide demonstration.
 *
 *   npm run test:gravity                       # every guide, prints one line each
 *   npm run test:gravity -- --only a,b         # some guides
 *   npm run test:gravity -- --out r.json       # every number
 *   npm run test:gravity -- --md r.md          # per-exercise table
 *   npm run test:gravity -- --no-dense --no-kin
 *
 * The test does not trust the solver that built the pose. It reads the posed performer, cuts it
 * into rigid segments (MuJoCo), lets go of the segments a person would not be holding up, runs
 * gravity, and also measures the pose directly. See checks/gravity/README.md.
 */
import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { from } from '../../asset-pipeline/motion/geometry'
import { createMovementRig } from '../../src/motion/movementRig'
import { sampleStudio } from '../../src/motion/studio/sample'
import { newProject } from '../../src/studio/project'
import { scores, type AuthoredId } from '../../src/studio/choreography'
import { clips } from '../../src/studio/clips'
import { SEGS, segIndex } from './segments'
import { posedVertices, segmentHulls, segmentLows, settle, vertexSegments } from './engine'
import { holdsFor } from './holds'
import { propsFor } from './props'
import { kinematics } from './kinematics'

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    out: { type: 'string' },
    md: { type: 'string' },
    quiet: { type: 'boolean' },
    'no-dense': { type: 'boolean' },
    'no-kin': { type: 'boolean' },
    strict: { type: 'boolean' },
  },
})
/** Every threshold of the test, in one place. Lengths in metres, angles in degrees. */
export const TOLERANCE = {
  /** The held body drops this far when gravity runs: it was floating above its support. Skin compresses about 10 mm under body weight, so less than this is rest. */
  float: 0.015,
  /** The same on a chair: an upholstered seat compresses another 15 mm. */
  floatSeat: 0.03,
  /** Sinking into the floor in the authored pose. */
  sink: 0.008,
  /** A relaxed segment hangs this far above its support and falls. */
  fall: 0.012,
  /** The pelvis rolls or tips this far under gravity. */
  tilt: 6,
  /** The whole-body centre of mass slides this far across the floor. */
  slide: 0.04,
  /** In a move the body may sit this far above its support before it is called unsupported. */
  motionDrop: 0.025,
  /** Centre of mass outside the base of support by more than this (m). */
  balance: 0.02,
  /** A planted contact drifts this far (m). */
  planted: 0.025,
  /** Joint outside its range by more than this (deg). */
  range: 3,
  /** Peak jerk of a tracked point (m/s^3) and angular speed of pelvis, chest, head (deg/s). */
  jerk: 150,
  spin: 150,
  /** A region a posture rests on is this far off the floor where the pose stops (m). */
  rest: 0.025,
  /** Left and right versions of a one-sided guide differ by more than this (m). */
  mirror: 0.015,
}
const T = TOLERANCE
/**
 * The regions each posture lies, sits or kneels on, by the test's own table (not the solver's
 * `RESTS_ON`). A region listed here must be within `rest` of the floor wherever the pose stops;
 * a pose that holds it up must say so by being a different posture. Gaps are in mm.
 */
type Gap = { what: string; mm: number } | undefined
const at = (low: Float32Array, names: string[]): Gap => {
  let worst: Gap
  for (const n of names) {
    const mm = low[segIndex(n)]
    if (!worst || mm > worst.mm) worst = { what: n, mm }
  }
  return worst
}
const bothOf = (...p: string[]) => p.flatMap((n) => [`L.${n}`, `R.${n}`])
const closest = (low: Float32Array, a: string, b: string): Gap => {
  const x = at(low, [a]),
    y = at(low, [b])
  return x!.mm < y!.mm ? x : y
}
/** A sitter rests on the pelvis or either thigh: the sit bones belong to the thigh's skin weights. */
const sits = (l: Float32Array): Gap => {
  const names = ['pelvis', 'L.thigh', 'R.thigh']
  let best: Gap
  for (const n of names)
    if (!best || l[segIndex(n)] < best.mm) best = { what: n, mm: l[segIndex(n)] }
  return best
}
const MUST_REST: Partial<Record<string, (low: Float32Array) => Gap>> = {
  supine: (l) => at(l, ['pelvis', 'lumbar', 'spine', 'chest']),
  prone: (l) => at(l, ['pelvis', 'lumbar', 'spine', 'chest', ...bothOf('thigh')]),
  side: (l) => at(l, ['pelvis', 'lumbar']),
  floorSeat: (l) => sits(l),
  longSit: (l) => sits(l),
  straddle: (l) => sits(l),
  butterfly: (l) => sits(l),
  kneel: (l) => at(l, bothOf('shin')),
  heelSit: (l) => at(l, bothOf('shin')),
  allFours: (l) => at(l, bothOf('shin')),
  // One knee is down, the other foot is up.
  halfKneel: (l) => closest(l, 'L.shin', 'R.shin'),
  split: (l) => at(l, bothOf('thigh')),
  // The rear leg lies on the floor: the lower of the two shins, and its thigh.
  pigeon: (l) => {
    const rear = l[segIndex('L.shin')] < l[segIndex('R.shin')] ? 'L' : 'R'
    return at(l, [rear + '.shin', rear + '.thigh'])
  },
}
const rig = createMovementRig(),
  skin = await from('src/motion/studio/assets/performer.glb', true),
  owner = vertexSegments(skin),
  project = newProject()
const ids = (values.only?.split(',') ??
  Object.keys(scores).filter((id) => (clips as any)[id]?.guide)) as AuthoredId[]
// Hand-written presets (push-up, squat, curl) have no score: nothing to hold or release.
ids.splice(0, ids.length, ...ids.filter((id) => scores[id]))
const TRAVEL = new Set(['inchworm', 'wall-walk', 'ninety-ninety', 'ball-backbend'])
const mm = (v: number) => (v * 1000).toFixed(0) + ' mm'

type Row = {
  id: string
  posture: string
  beats: any[]
  dense: any[]
  kin?: any
  findings: { kind: string; text: string }[]
}
const rows: Row[] = []
const t0 = Date.now()
for (const id of ids) {
  const clip = (clips as any)[id],
    score = scores[id],
    side = 'left' as const
  const seated = score.posture === 'chair' || score.posture === 'figureFour'
  const row: Row = { id, posture: score.posture, beats: [], dense: [], findings: [] }
  const seen = new Set<string>()
  const add = (kind: string, text: string) => {
    if (!seen.has(kind + text)) (seen.add(kind + text), row.findings.push({ kind, text }))
  }
  const times = [...new Set<number>(clip.phases.map((p: [number, string]) => +p[0].toFixed(3)))]
  for (const t of times) {
    sampleStudio(rig, id, t, side, project)
    rig.root.updateMatrixWorld(true)
    const hulls = segmentHulls(rig, posedVertices(rig, skin), owner)
    const hold = holdsFor(id, t, rig, segmentLows(rig, hulls)),
      props = propsFor(id, side)
    const r = settle(rig, hulls, {
      held: hold.held,
      pinned: hold.pinned,
      ties: hold.ties,
      props: props.xml,
    })
    const label = clip.phases.find((p: [number, string]) => Math.abs(p[0] - t) < 1e-3)?.[1]
    const at = `@${t.toFixed(1)}s`
    row.beats.push({ t, label, hold: hold.why, ...r, support0: undefined })
    if (r.rootDrop > (seated ? T.floatSeat : T.float))
      add('float', `${at} body hangs ${mm(r.rootDrop)} above its support and falls`)
    if (r.low0 < -T.sink) add('sink', `${at} ${mm(-r.low0)} inside the floor`)
    if (r.rootTilt > T.tilt)
      add('tips', `${at} pelvis rolls ${r.rootTilt.toFixed(0)} deg under gravity`)
    if (r.comSlide > T.slide) add('slides', `${at} body slides ${mm(r.comSlide)}`)
    for (const [i, s] of r.segs.entries())
      if (!s.held && s.low0 > T.fall && s.drop > T.fall)
        add(
          'relaxed-falls',
          `${at} ${SEGS[i].name} rests ${mm(s.low0)} above the floor and drops ${mm(s.drop)}`,
        )
  }
  if (!values['no-dense'] && !score.gear?.includes('bed')) {
    for (let t = 0.5; t < clip.seconds; t += 0.5) {
      if (times.some((b) => Math.abs(b - t) < 0.2)) continue
      sampleStudio(rig, id, t, side, project)
      rig.root.updateMatrixWorld(true)
      const hulls = segmentHulls(rig, posedVertices(rig, skin), owner)
      const hold = holdsFor(id, t, rig, segmentLows(rig, hulls))
      const all = new Set(SEGS.map((_, i) => i))
      const r = settle(
        rig,
        hulls,
        { held: all, pinned: hold.pinned, props: propsFor(id, side).xml },
        0.4,
      )
      row.dense.push({ t, drop: r.rootDrop, tilt: r.rootTilt, low0: r.low0 })
      if (id !== 'bar-hang' && r.rootDrop > T.motionDrop)
        add(
          'unsupported-in-motion',
          `@${t.toFixed(1)}s body is ${mm(r.rootDrop)} off its support mid-move`,
        )
    }
  }
  if (!values['no-kin']) {
    const holds: [number, number][] = []
    const f = score.frames
    for (let i = 1; i < f.length; i++)
      if (JSON.stringify(f[i].pose) === JSON.stringify(f[i - 1].pose))
        holds.push([f[i - 1].time, f[i].time])
    const atRest = (t: number) =>
      f.some((fr) => Math.abs(fr.time - t) < 0.01) || holds.some(([a, b]) => t >= a && t <= b)
    const k = kinematics(rig, skin, owner, id, side, atRest, TRAVEL.has(id))
    row.kin = { ...k, low: undefined, margins: k.margins.map((v) => Math.round(v)) }
    if (k.motion.bad > 3)
      add(
        'balance-in-motion',
        `${k.motion.bad} of ${k.motion.frames} moving frames (30 Hz) have the centre of mass over 30 mm outside the contacts, worst ${(-k.motion.worst).toFixed(0)} mm at ${k.motion.at.toFixed(1)} s`,
      )
    if (k.motion.airborne > 3)
      add(
        'airborne',
        `${k.motion.airborne} frames (30 Hz) with no part of the body within 30 mm of the floor, from ${k.motion.airborneAt.toFixed(1)} s`,
      )
    // Regions a posture rests on must touch where the pose stops (beats and holds).
    const need = MUST_REST[score.posture]
    if (need)
      for (let f = 0; f < k.low.length; f++) {
        const t = (f * 2) / k.hz
        if (!atRest(t)) continue
        const gap = need(k.low[f])
        if (gap && gap.mm > T.rest * 1000)
          add('region-gap', `@${t.toFixed(1)}s ${gap.what} ${gap.mm.toFixed(0)} mm above the floor`)
      }
    if (k.balance < -T.balance * 1000)
      add(
        'balance',
        `@${k.balanceAt.toFixed(1)}s centre of mass ${(-k.balance).toFixed(0)} mm outside the base of support`,
      )
    for (const s of k.slide)
      if (s.mm > T.planted * 1000)
        add(
          'planted-slide',
          `@${s.at.toFixed(1)}s ${s.seg} slides ${s.mm.toFixed(0)} mm while on the floor`,
        )
    for (const r of k.range)
      if (r.value > T.range)
        add(
          'joint-range',
          `@${r.at.toFixed(1)}s ${r.key} ${r.value.toFixed(0)} deg outside ${r.lo}..${r.hi}`,
        )
    const popKeys = new Map<string, { deg: number; at: number }>()
    for (const p of k.pops)
      if (!popKeys.has(p.key) || p.deg > popKeys.get(p.key)!.deg) popKeys.set(p.key, p)
    for (const [key, p] of popKeys)
      add('pop', `@${p.at.toFixed(2)}s ${key} jumps ${p.deg.toFixed(1)} deg in one frame`)
    if (k.jerk > T.jerk) add('jerk', `${k.jerkAt} peak jerk ${k.jerk.toFixed(0)} m/s3`)
    if (k.spin.dps > T.spin)
      add(
        'fast-trunk',
        `${k.spin.seg} turns ${k.spin.dps.toFixed(0)} deg/s at ${k.spin.at.toFixed(2)} s`,
      )
    if (k.mirror > T.mirror * 1000)
      add(
        'mirror',
        `right side differs from the mirrored left by ${k.mirror.toFixed(0)} mm (${k.mirrorAt})`,
      )
  }
  rows.push(row)
  if (!values.quiet)
    console.log(
      id.padEnd(32),
      row.findings.length ? [...new Set(row.findings.map((x) => x.kind))].join(' ') : 'ok',
    )
}
if (values.out) writeFileSync(values.out, JSON.stringify(rows, null, 1))
const kinds = new Map<string, number>()
for (const r of rows)
  for (const k of new Set(r.findings.map((f) => f.kind))) kinds.set(k, (kinds.get(k) ?? 0) + 1)
if (values.md) {
  const lines = ['| guide | posture | findings |', '| --- | --- | --- |']
  for (const r of rows)
    lines.push(
      `| ${r.id} | ${r.posture} | ${r.findings.length ? r.findings.map((x) => `${x.kind} ${x.text}`).join('<br>') : 'ok'} |`,
    )
  writeFileSync(values.md, lines.join('\n') + '\n')
}
const failing = rows.filter((r) => r.findings.length)
console.log(
  `${rows.length} guides in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${failing.length} with findings: ` +
    [...kinds]
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${k} ${n}`)
      .join(', '),
)
if (values.strict && failing.length) process.exit(1)
