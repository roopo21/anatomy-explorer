/**
 * Rigid-body gravity test bench on MuJoCo (WASM). The performer's posed surface is cut into 18
 * convex segments, the segments the person holds are welded in place and the relaxed ones become
 * joints with limits and damping. Gravity then runs; whatever moves was not actually at rest.
 *
 * The solver under test is used for one thing only: to place the rig in the authored pose. Support,
 * balance and falling all come out of the engine.
 */
import loadMujoco from '@mujoco/mujoco'
import { Matrix4, Quaternion, Vector3 } from 'three'
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js'
import { indexOfJoint, joints, local, type Joint } from '../../src/motion/joints'
import { digitTips } from '../../src/motion/distalJoints'
import type { MovementRig } from '../../src/motion/movementRig'
import type { Skin } from '../../src/motion/physics/analyse'
import { SEGS, TOTAL_MASS, rad, segmentOfJoint } from './segments'

export const mujoco = await loadMujoco()

/** Skinned vertex positions of the performer for the rig's current pose. */
export function posedVertices(rig: MovementRig, skin: Skin[], out?: Float32Array) {
  const M = rig.skeleton.boneMatrices!
  const n = skin.reduce((a, s) => a + s.coords.length, 0)
  const o = out ?? new Float32Array(n)
  let w = 0
  for (const { coords, indices, weights } of skin)
    for (let i = 0, k = 0; i < coords.length; i += 3, k += 4) {
      const x = coords[i],
        y = coords[i + 1],
        z = coords[i + 2]
      let X = 0,
        Y = 0,
        Z = 0
      for (let j = k; j < k + 4; j++) {
        const wt = weights[j]
        if (!wt) continue
        const b = indices[j] * 16
        X += wt * (M[b] * x + M[b + 4] * y + M[b + 8] * z + M[b + 12])
        Y += wt * (M[b + 1] * x + M[b + 5] * y + M[b + 9] * z + M[b + 13])
        Z += wt * (M[b + 2] * x + M[b + 6] * y + M[b + 10] * z + M[b + 14])
      }
      o[w++] = X
      o[w++] = Y
      o[w++] = Z
    }
  return o
}
/** The segment each skinned vertex belongs to: the one that owns its heaviest joint weight. */
export function vertexSegments(skin: Skin[]) {
  const out: number[] = []
  // The spine joints carry almost no weight of their own (the skin blends them), so the four trunk
  // slices are cut by height in the bind pose, halfway between joints, instead.
  const cuts = [0.925, 1.035, 1.18]
  for (const { coords, indices, weights } of skin)
    for (let k = 0, v = 0; k < weights.length; k += 4, v += 3) {
      let top = k
      for (let j = k; j < k + 4; j++) if (weights[j] > weights[top]) top = j
      let seg = segmentOfJoint[indices[top]]
      if (seg <= 3) seg = cuts.filter((c) => coords[v + 1] > c).length
      out.push(seg)
    }
  return Uint8Array.from(out)
}

const wm = (rig: MovementRig, joint: number) => rig.bones[joint].matrixWorld
const f = (v: number) => (+v.toFixed(6)).toString()
const TMP = new Vector3()
const rot = (q: Quaternion) => `${f(q.w)} ${f(q.x)} ${f(q.y)} ${f(q.z)}`
const twist = (q: Quaternion, axis: Vector3) =>
  2 * Math.atan2(q.x * axis.x + q.y * axis.y + q.z * axis.z, q.w)
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export type Prop = { xml: string }
export type SceneSpec = {
  /** Segments the person holds in the authored shape (welded to their parent). */
  held: ReadonlySet<number>
  /** Segments held fixed in space, e.g. a hand gripping a wall or a post. */
  pinned?: ReadonlySet<number>
  /** Pairs of segments held together (a hand holding a shin): [hand, target]. */
  ties?: readonly (readonly [number, number])[]
  /** Extra static geometry for weight-bearing props, as MJCF geoms in the world. */
  props?: string
  /** A guide whose floor is raised (mat) or has none (hang): heights are measured from here. */
  floor?: number
}
export type SegState = {
  held: boolean
  /** Lowest vertex of the segment, metres above the floor, before and after settling. */
  low0: number
  low1: number
  /** Centre of mass movement, metres: down (+) and across the floor. */
  drop: number
  slide: number
  /** Rotation of the segment from its authored orientation, degrees. */
  turn: number
}
export type SimResult = {
  segs: SegState[]
  /** Lowest point of the whole body above the floor before and after (metres, negative = in the floor). */
  low0: number
  low1: number
  /** Movement of the whole-body centre of mass, metres: down (+) and across. */
  comDrop: number
  comSlide: number
  /** Movement and tilt of the pelvis, the root of the model. */
  rootDrop: number
  rootSlide: number
  rootTilt: number
  /** Fastest segment at the end, m/s: if the body has not stopped the test is inconclusive. */
  endSpeed: number
  /** Joints pressed against their limit at the end (relaxed segments hanging on a stop). */
  atLimit: string[]
  /** Worst initial contact depth the engine reported, metres. */
  penetration0: number
  /** Floor contacts at the start: [x, z, segment, depth], and the whole-body centre of mass [x, z]. */
  support0: [number, number, number, number][]
  /** The same after settling: where the body ends up resting. */
  support1: [number, number, number, number][]
  com0: [number, number]
  ok: boolean
}

/**
 * One contact point per 20 mm cell of the segment, the one lowest in the world at the start, keeps
 * the model small and the floor-facing side of every hull exact. (The far side is not needed: a
 * body that rolls onto it has already failed.)
 */
function thin(pts: Vector3[], W: Matrix4) {
  const cell = new Map<string, { v: Vector3; y: number }>()
  for (const v of pts) {
    const y = TMP.copy(v).applyMatrix4(W).y
    const key = `${Math.round(v.x / 0.02)},${Math.round(v.y / 0.02)},${Math.round(v.z / 0.02)}`
    const hit = cell.get(key)
    if (!hit || y < hit.y) cell.set(key, { v, y })
  }
  return [...cell.values()].map((c) => c.v)
}
export type Chunk = { pts: Vector3[]; volume: number; centroid: Vector3; half: Vector3 }
function hullOf(pts: Vector3[]): Chunk | undefined {
  if (pts.length < 8) return undefined
  const hull = new ConvexHull().setFromPoints(pts)
  const out = new Set<Vector3>()
  let volume = 0
  const c = new Vector3(),
    centroid = new Vector3()
  for (const p of pts) c.add(p)
  c.divideScalar(pts.length)
  for (const face of hull.faces) {
    const v: Vector3[] = []
    let e = face.edge
    do {
      out.add(e.head().point)
      v.push(e.head().point)
      e = e.next
    } while (e !== face.edge)
    for (let k = 1; k + 1 < v.length; k++) {
      const a = v[0].clone().sub(c),
        b = v[k].clone().sub(c),
        d = v[k + 1].clone().sub(c)
      const vol = Math.abs(a.dot(b.clone().cross(d))) / 6
      volume += vol
      // Tetrahedron centroid: the mean of the apex (c) and the three face corners.
      centroid.addScaledVector(
        v[0]
          .clone()
          .add(v[k])
          .add(v[k + 1])
          .add(c)
          .multiplyScalar(0.25),
        vol,
      )
    }
  }
  if (out.size < 4 || volume <= 0) return undefined
  centroid.divideScalar(volume)
  const lo = new Vector3(Infinity, Infinity, Infinity),
    hi = lo.clone().negate()
  for (const p of out) (lo.min(p), hi.max(p))
  const box = hi.clone().sub(lo),
    scale = Math.cbrt(volume / Math.max(1e-9, box.x * box.y * box.z))
  return { pts: [...out], volume, centroid, half: box.multiplyScalar(0.5 * scale) }
}
/**
 * Convex pieces of each segment in its own frame, from the posed vertex cloud. A convex hull of the
 * whole trunk slice would rest on a ridge, and the engine gives a hull only four contact points,
 * so the trunk slices are cut into three side-to-side pieces: shoulder blades and buttocks then
 * carry weight where a body's do.
 */
export function segmentHulls(rig: MovementRig, verts: Float32Array, owner: Uint8Array) {
  rig.root.updateMatrixWorld(true)
  const inv = SEGS.map((s) => wm(rig, s.root).clone().invert())
  const buckets: Vector3[][] = SEGS.map(() => [])
  for (let i = 0; i < owner.length; i++)
    buckets[owner[i]].push(
      TMP.set(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2])
        .applyMatrix4(inv[owner[i]])
        .clone(),
    )
  return buckets.map((pts, i) => {
    const parts =
      i <= 3
        ? [
            pts.filter((p) => p.x < -0.045),
            pts.filter((p) => Math.abs(p.x) <= 0.055),
            pts.filter((p) => p.x > 0.045),
          ]
        : [pts]
    return parts.map(hullOf).filter((h): h is Chunk => !!h)
  })
}

/**
 * A hand touches the floor with its carpus, knuckles and finger pads (the performer's own hands
 * are coarse mittens, so the skeleton's fingers are used, as the project's own grounding does).
 * Returned as spheres in the hand frame: [x, y, z, radius].
 */
function handSpheres(rig: MovementRig, name: string) {
  const side = name.startsWith('L') ? 'left' : 'right',
    hand = rig.bones[indexOfJoint[(side + 'Hand') as Joint]],
    inv = hand.matrixWorld.clone().invert(),
    out: [number, number, number, number][] = []
  const add = (v: Vector3, r: number) => {
    v.applyMatrix4(inv)
    out.push([v.x, v.y, v.z, r])
  }
  add(hand.getWorldPosition(new Vector3()), 0.025)
  for (const digit of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
    const count = digit === 'Thumb' ? 2 : 3
    for (let k = 1; k <= count; k++)
      add(
        rig.bones[indexOfJoint[(side + digit + k) as Joint]].getWorldPosition(new Vector3()),
        0.016,
      )
    const distal = indexOfJoint[(side + digit + count) as Joint],
      tip = digitTips[(side + digit) as keyof typeof digitTips]
    add(rig.bones[distal].localToWorld(local(distal, tip[0], tip[1], tip[2])), 0.01)
  }
  return out
}

type Built = {
  xml: string
  qpos: Map<string, number[]>
  /** Collision shapes of each segment in its frame: [x, y, z, radius]. */
  shapes: [number, number, number, number][][]
}
function build(rig: MovementRig, hulls: Chunk[][], spec: SceneSpec): Built {
  rig.root.updateMatrixWorld(true)
  const qpos = new Map<string, number[]>()
  const shapes: Built['shapes'] = SEGS.map(() => [])
  const W = SEGS.map((s) => wm(rig, s.root))
  const children = SEGS.map((_, i) =>
    SEGS.map((s, k) => (s.parent === i ? k : -1)).filter((k) => k >= 0),
  )
  const assets: string[] = []
  const pins: string[] = [],
    welds: string[] = []
  const body = (i: number, depth: number): string => {
    const s = SEGS[i],
      pad = '  '.repeat(depth)
    const relaxed = !spec.held.has(i) && s.type !== 'free'
    const m = s.parent < 0 ? W[i] : W[s.parent].clone().invert().multiply(W[i])
    const p = new Vector3(),
      q = new Quaternion(),
      sc = new Vector3()
    m.decompose(p, q, sc)
    let attrs = '',
      joint = ''
    if (s.type === 'free') {
      const wp = new Vector3(),
        wq = new Quaternion()
      W[i].decompose(wp, wq, sc)
      joint = `${pad}  <freejoint name="root"/>\n`
      qpos.set('root', [wp.x, wp.y, wp.z, wq.w, wq.x, wq.y, wq.z])
    } else if (!relaxed) attrs = ` pos="${f(p.x)} ${f(p.y)} ${f(p.z)}" quat="${rot(q)}"`
    else if (s.type === 'ball') {
      attrs = ` pos="${f(p.x)} ${f(p.y)} ${f(p.z)}"`
      const angle = 2 * Math.acos(Math.min(1, Math.abs(q.w)))
      joint = `${pad}  <joint name="j${i}" type="ball" range="0 ${f(Math.max(s.limit, angle + 0.05))}" damping="${s.damping}" armature="0.01"/>\n`
      qpos.set('j' + i, [q.w, q.x, q.y, q.z])
    } else {
      const h = s.hinge!
      // The hinge angle is the twist about the joint's flexion axis; whatever else the pose adds
      // (forearm turn, a few degrees of knee swing) stays fixed in the body frame.
      const src = h.viaUlna !== undefined ? rig.bones[h.viaUlna].quaternion : q
      const th = wrapPi(twist(src, h.axis))
      const R = new Quaternion().setFromAxisAngle(h.axis, th)
      const resid = R.clone().invert().multiply(q)
      const axisB = h.axis.clone().applyQuaternion(resid.clone().invert())
      attrs = ` pos="${f(p.x)} ${f(p.y)} ${f(p.z)}" quat="${rot(resid)}"`
      const lo = Math.min(rad(h.lo - h.bind), th - 0.02),
        hi = Math.max(rad(h.hi - h.bind), th + 0.02)
      joint = `${pad}  <joint name="j${i}" type="hinge" axis="${f(axisB.x)} ${f(axisB.y)} ${f(axisB.z)}" range="${f(lo)} ${f(hi)}" damping="${s.damping}" armature="0.005"/>\n`
      qpos.set('j' + i, [th])
    }
    const chunks = hulls[i]
    let geom = ''
    if (s.name.endsWith('hand')) {
      const balls = handSpheres(rig, s.name)
      shapes[i] = balls
      geom = balls
        .map(
          (b) =>
            `${pad}  <geom contype="1" type="sphere" pos="${f(b[0])} ${f(b[1])} ${f(b[2])}" size="${b[3]}" mass="${f((s.mass * TOTAL_MASS) / balls.length)}"/>\n`,
        )
        .join('')
    } else if (chunks.length) {
      const vol = chunks.reduce((a, c) => a + c.volume, 0)
      shapes[i] = chunks.flatMap((c) =>
        thin(c.pts, W[i]).map((v): [number, number, number, number] => [v.x, v.y, v.z, 0.002]),
      )
      geom = chunks
        .map((c) => {
          // A box of the hull's volume at its centroid carries the mass and inertia; the hull's
          // vertices, as small spheres, carry the contact. A polytope rests on the floor on its
          // vertices, and the engine gives a hull only four contact points however flat the sole,
          // which tips a standing body.
          const balls = thin(c.pts, W[i])
            .map(
              (v) =>
                `${pad}  <geom type="sphere" pos="${f(v.x)} ${f(v.y)} ${f(v.z)}" size="0.002" mass="0"/>\n`,
            )
            .join('')
          return `${pad}  <geom type="box" contype="0" pos="${f(c.centroid.x)} ${f(c.centroid.y)} ${f(c.centroid.z)}" size="${f(c.half.x)} ${f(c.half.y)} ${f(c.half.z)}" mass="${f((s.mass * TOTAL_MASS * c.volume) / vol)}"/>\n${balls}`
        })
        .join('')
    } else geom = `${pad}  <geom type="sphere" size="0.03" mass="${f(s.mass * TOTAL_MASS)}"/>\n`
    if (spec.pinned?.has(i)) {
      const wp = new Vector3(),
        wq = new Quaternion()
      W[i].decompose(wp, wq, sc)
      pins.push(
        `  <body name="pin${i}" mocap="true" pos="${f(wp.x)} ${f(wp.y)} ${f(wp.z)}" quat="${rot(wq)}"/>`,
      )
      welds.push(
        `    <weld body1="b${i}" body2="pin${i}" relpose="0 0 0 1 0 0 0" solref="0.01 1"/>`,
      )
    }
    return `${pad}<body name="b${i}"${attrs}>\n${joint}${geom}${children[i].map((k) => body(k, depth + 1)).join('')}${pad}</body>\n`
  }
  for (const [a, b] of spec.ties ?? []) {
    const rel = W[a].clone().invert().multiply(W[b]),
      p = new Vector3(),
      q = new Quaternion(),
      sc = new Vector3()
    rel.decompose(p, q, sc)
    welds.push(
      `    <weld body1="b${a}" body2="b${b}" relpose="${f(p.x)} ${f(p.y)} ${f(p.z)} ${rot(q)}" solref="0.01 1"/>`,
    )
  }
  const tree = body(0, 2)
  const xml = `<mujoco>
  <compiler angle="radian" autolimits="true"/>
  <option timestep="0.004" gravity="0 -9.81 0" integrator="implicitfast" cone="elliptic"/>
  <default><geom contype="3" conaffinity="0" friction="0.9 0.005 0.0001" solref="0.04 1" solimp="0.9 0.95 0.01"/></default>
  <asset>
${assets.join('\n')}
  </asset>
  <worldbody>
    <geom name="floor" type="plane" conaffinity="1" zaxis="0 1 0" size="6 6 0.1" pos="0 ${f(spec.floor ?? 0)} 0"/>
${spec.props ?? ''}
${pins.join('\n')}
${tree}  </worldbody>
  <equality>
${welds.join('\n')}
  </equality>
</mujoco>`
  return { xml, qpos, shapes }
}

const lowestOf = (data: any, shapes: Built['shapes'], i: number, id: number) => {
  const p = data.xpos,
    R = data.xmat
  let low = Infinity
  const o = id * 9,
    b = id * 3
  for (const v of shapes[i]) {
    const y = R[o + 3] * v[0] + R[o + 4] * v[1] + R[o + 5] * v[2] + p[b + 1] - v[3]
    if (y < low) low = y
  }
  return low
}
const angleBetween = (a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number) => {
  const d = Math.abs(
    a[ao] * b[bo] + a[ao + 1] * b[bo + 1] + a[ao + 2] * b[bo + 2] + a[ao + 3] * b[bo + 3],
  )
  return 2 * Math.acos(Math.min(1, d))
}

/** Place the rig's current pose into the engine, let go of the relaxed segments and run gravity. */
export function settle(
  rig: MovementRig,
  hulls: Chunk[][],
  spec: SceneSpec,
  seconds = 1.6,
): SimResult {
  const { xml, qpos, shapes } = build(rig, hulls, spec)
  const model = mujoco.MjModel.from_xml_string(xml)
  const data = new mujoco.MjData(model)
  try {
    const nameId = (type: any, n: string) => mujoco.mj_name2id(model, type.value, n)
    const bodies = SEGS.map((_, i) => nameId(mujoco.mjtObj.mjOBJ_BODY, 'b' + i))
    for (const [name, q] of qpos) {
      const jid = nameId(mujoco.mjtObj.mjOBJ_JOINT, name)
      const adr = model.jnt_qposadr[jid]
      q.forEach((v, k) => (data.qpos[adr + k] = v))
    }
    mujoco.mj_forward(model, data)
    const snap = () =>
      SEGS.map((_, i) => ({
        com: [
          data.xipos[bodies[i] * 3],
          data.xipos[bodies[i] * 3 + 1],
          data.xipos[bodies[i] * 3 + 2],
        ],
        q: Array.from(data.xquat.slice(bodies[i] * 4, bodies[i] * 4 + 4)) as number[],
        low: lowestOf(data, shapes, i, bodies[i]),
      }))
    const a = snap()
    let pen = 0
    const support0: SimResult['support0'] = []
    const bodyToSeg = new Map(bodies.map((b, i) => [b, i]))
    for (let c = 0; c < data.ncon; c++) {
      const ct = data.contact.get(c)!
      pen = Math.max(pen, -ct.dist)
      const bid = model.geom_bodyid[ct.geom1] || model.geom_bodyid[ct.geom2]
      support0.push([ct.pos[0], ct.pos[2], bodyToSeg.get(bid) ?? -1, -ct.dist])
    }
    const steps = Math.round(seconds / 0.004)
    for (let s = 0; s < steps; s++) mujoco.mj_step(model, data)
    const b = snap()
    const support1: SimResult['support1'] = []
    for (let c = 0; c < data.ncon; c++) {
      const ct = data.contact.get(c)!
      support1.push([
        ct.pos[0],
        ct.pos[2],
        bodyToSeg.get(model.geom_bodyid[ct.geom1] || model.geom_bodyid[ct.geom2]) ?? -1,
        -ct.dist,
      ])
    }
    // Speed of the fastest segment over the last few steps.
    let endSpeed = 0
    for (let i = 0; i < SEGS.length; i++)
      endSpeed = Math.max(
        endSpeed,
        Math.hypot(
          data.cvel[bodies[i] * 6 + 3],
          data.cvel[bodies[i] * 6 + 4],
          data.cvel[bodies[i] * 6 + 5],
        ),
      )
    const mass = SEGS.map((s) => s.mass)
    const com = (snapshot: typeof a) => {
      const c = [0, 0, 0]
      snapshot.forEach((s, i) => s.com.forEach((v, k) => (c[k] += v * mass[i])))
      return c
    }
    const c0 = com(a),
      c1 = com(b)
    const segs: SegState[] = SEGS.map((_, i) => ({
      held: spec.held.has(i),
      low0: a[i].low,
      low1: b[i].low,
      drop: a[i].com[1] - b[i].com[1],
      slide: Math.hypot(b[i].com[0] - a[i].com[0], b[i].com[2] - a[i].com[2]),
      turn: angleBetween(a[i].q, 0, b[i].q, 0) * (180 / Math.PI),
    }))
    const atLimit: string[] = []
    for (let i = 0; i < SEGS.length; i++) {
      const s = SEGS[i]
      if (spec.held.has(i) || s.type === 'free') continue
      const jid = nameId(mujoco.mjtObj.mjOBJ_JOINT, 'j' + i)
      const adr = model.jnt_qposadr[jid]
      if (s.type === 'hinge') {
        const lo = model.jnt_range[jid * 2],
          hi = model.jnt_range[jid * 2 + 1],
          v = data.qpos[adr]
        if (v < lo + 0.02 || v > hi - 0.02) atLimit.push(s.name)
      } else {
        const ang = 2 * Math.acos(Math.min(1, Math.abs(data.qpos[adr])))
        if (ang > model.jnt_range[jid * 2 + 1] - 0.03) atLimit.push(s.name)
      }
    }
    return {
      segs,
      low0: Math.min(...a.map((s) => s.low)),
      low1: Math.min(...b.map((s) => s.low)),
      comDrop: c0[1] - c1[1],
      comSlide: Math.hypot(c1[0] - c0[0], c1[2] - c0[2]),
      rootDrop: segs[0].drop,
      rootSlide: segs[0].slide,
      rootTilt: segs[0].turn,
      endSpeed,
      atLimit,
      penetration0: pen,
      support0,
      support1,
      com0: [c0[0], c0[2]],
      ok: Number.isFinite(c1[1]),
    }
  } finally {
    data.delete()
    model.delete()
  }
}
void joints

/** Lowest point of each segment in the authored pose, metres above the floor. */
export function segmentLows(rig: MovementRig, hulls: Chunk[][]) {
  return SEGS.map((sg, i) => {
    const W = wm(rig, sg.root)
    let low = Infinity
    for (const c of hulls[i])
      for (const v of c.pts) low = Math.min(low, TMP.copy(v).applyMatrix4(W).y)
    return low
  })
}
