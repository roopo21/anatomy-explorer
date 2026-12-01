# Gravity test (`npm run test:gravity`)

An independent physics test of every guide demonstration. It does not use the solver, the
settle step or the contact policy that built the pose; it only reads the posed performer.

## How it works

1. **Rigid bodies on gravity (MuJoCo WASM, `engine.ts`).** At every named beat the posed
   performer surface is cut into 18 convex segments (`segments.ts`). Masses are de Leva (1996),
   scaled to 75 kg. Contact is the hull's vertices as small spheres on a soft floor (about 9 mm of
   tissue compliance); hands touch with carpus, knuckle and finger-pad spheres because the
   performer's own hands are mittens. Knee and elbow are hinges with goniometry ranges; the other
   joints are ball joints with a cone limit.
2. **Held or relaxed (`holds.ts`).** A held segment is welded in its authored place (muscles keep
   the shape), a relaxed one is a free joint with damping. Upright and supported postures hold the
   whole body. Lying postures hold the trunk but relax the head and any limb that is nearly
   straight along the floor or hangs at the side, unless a hand holds it. A hand on a wall, post,
   door, bar or table is pinned in space; a hand on a leg is welded to it. Every decision is
   written next to the beat in the JSON report (`beats[].hold`).
3. **Gravity runs for 1.6 s.** What moves was not at rest: a held body that drops was floating, a
   pelvis that rolls was balanced on a ridge, a relaxed limb that drops was hovering.
4. **Mid-move support.** Every half second between beats the body is placed, all held, and run
   for 0.4 s: a body that drops more than 25 mm is unsupported mid-move (a floating hip switch).
5. **Direct measurements (`kinematics.ts`, 60 Hz).** Skin gap and sink per segment, centre of
   mass against the convex hull of floor contacts, planted foot/hand/shin slide, joint ranges
   against a table of AAOS and Norkin-White ranges that is separate from `LIMITS`, one-frame pops,
   jerk, trunk angular speed, and the left/right mirror of one-sided guides.

All thresholds are in `TOLERANCE` in `run.ts`.

## Reading a report

```bash
npm run test:gravity                          # one line per guide, exit 0 (report only)
npx tsx checks/gravity/run.ts --only knee-to-chest --md out.md --out out.json
npx tsx checks/gravity/run.ts --strict        # exit 1 on any finding
npx tsx checks/gravity/probe.ts knee-to-chest 1.7   # per-segment drop, slide, turn, contacts
```

Finding kinds: `float`, `sink`, `tips`, `slides`, `relaxed-falls`, `unsupported-in-motion`,
`balance`, `planted-slide`, `joint-range`, `pop`, `jerk`, `fast-trunk`, `mirror`.

## Limits of the model

- Rigid segments cannot flatten like flesh. The soft floor stands in for about 9 mm of tissue; a
  body that settles by less than that is at rest.
- A hand holding a leg is a weld, not a grip. Finger shape is not simulated.
- Prop contact exists for rollers, pillow, ball, bed, step and chair seat only.
- Whether a limb is "relaxed" is a judgement (`holds.ts`); change it there, with a reason.
