---
name: gravity-contact
description: How to make a lying, sitting or kneeling pose obey gravity in Anatomy Explorer - what rests on the floor, what is held up on purpose, how to run the independent gravity test (npm run test:gravity) and read its findings. Use whenever you author or change a floor posture, a transition between floor postures, or the settle and grounding code.
---

# Gravity and floor contact

The owner's bar is a body that touches the ground like real gravity, in every frame. The solver's
own checks passed while bodies still hovered, so `npm run test:gravity` is separate from them: it
reads the posed performer and tests it with a rigid-body engine (MuJoCo) and direct measurements.
Read `checks/gravity/README.md` for how it works.

## What counts as resting

- Lying (supine, prone, side): the back, belly or side rests on the floor; the head, arms and any
  limb lying along the floor rest too. A limb that is held up (a raised leg, a head lifted in a
  cobra) must be held on purpose and say so (`held` in the pose, or a posture where it is normal).
- Sitting and kneeling: the sit bones or thighs, or the shins, rest. A transition between two
  sitting or kneeling positions keeps the body on those regions or has a hand and a foot take the
  weight with the centre of mass inside them. A body held up by one heel is airborne.
- Skin compresses about 15 mm under load, a seat cushion another 15 mm. A gap bigger than that is
  a floating body, not tissue.

## Procedure for a floor posture

1. Author the pose. Name what is held with `held` (legs, arms, trunk) and let the rest fall.
2. `npx tsx checks/gravity/run.ts --only <id> --md out.md`; read every finding. Fix the pose, not
   the threshold. `npx tsx checks/gravity/margin.ts <id> 0 9` prints the centre-of-mass margin and
   the regions touching per frame; `lows.ts <id> t1,t2` prints every segment's lowest point.
3. Look at stills from Side, Front, Overhead and Floor (`npm run stills:guides -- --angles
Side,Front,Overhead,Floor`). A shadow detached from the body is a gap the number missed.
4. `npm run check` and `npm run format:check`.

## Rules for the code

- Root height comes from contact. `groundGuide` rests the body, then `restTrunk` lowers a lying
  trunk onto the floor with planted feet kept in place, and `restArms` lowers relaxed arms.
- A transition may not lift the body to clear a foot (`clearFloorFeet` last resort); draw the foot
  up, or author an intermediate beat. The 90/90 hip switch is the open case.
- Never fix a gap by moving one structure; all placement goes through the pose.
- Do not raise a tolerance to make a finding disappear. Write the reason in the PR.
