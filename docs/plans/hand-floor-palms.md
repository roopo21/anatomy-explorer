# Floor palms and the four guides that still hover

Date: 2026-11-30. Status: Active. This plan records what PR #13 changed for hands on the floor in Motion Lab, what it measured, and the exact body-pose changes four guides still need. The body pose and gravity work belongs to PR #14, so this plan names the change and does not make it.

## What changed

- **Planted palms lean.** A flat palm under a vertical forearm needs 85 to 90 degrees of wrist extension. `fixturePoint` (`src/motion/studio/guides/contacts.ts`) now plants the hand ahead of the shoulder per posture, so the forearm leans about 20 degrees. Measured peak wrist extension, before to after: cat-cow 86 to 68, adductor-rock-back 86 to 70, kneeling-back-extension 86 to 72, thread-the-needle 86 to 75, pigeon 82 to 75, all-fours-thoracic-rotation 86 to 68, seated-reverse-reach 85 to 66.
- **The cap is enforced.** `check:hands` fails any planted palm (pad within 3 cm of the floor, facing it) above 75 degrees (`PLANTED_WRIST_MAX`). Active extension is 70 (AAOS), the passive end is 85 to 95 (Kapandji), everyday use is about 30 (Hume 1990). No source found gives a safe loaded angle, so 75 is a design rule, stated as one. Exempt, with reasons in the check: `all-fours-wrist-flexor` (the stretch is the passive end), `inchworm` and `lunge-with-rotation` (body pose, below).
- **Fingers lie on the floor.** `conformPalmsToFloor` (`src/motion/studio/guides/grips.ts`) runs the Hand Lab floor solver on every planted palm, blended in by how planted the palm is, so touchdown and lift-off do not pop.
- **Grips measure the thumb.** `check:hands` limits the thumb to 6 mm into a shaft and 30 mm off it.

## Guides that still hover (`PHYSICS_PENDING` in `checks/check-hands.ts`)

Numbers are metres in the guide's world frame, left hand, at the held beat. Arm length shoulder to wrist is 0.53.

| Guide                  | Palm above floor | Why the arm cannot get down                                                                                                                                                | Body change that fixes it                                                                                                                                                                                                     |
| ---------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seated-reverse-reach` | 35 to 42 mm      | Shoulder y 0.53, wrist 0.06, so the reach is 0.50 of 0.53, but the elbow folds to 44 to 52 degrees because the hand must also face the floor with the fingers turned out.  | Lean the trunk about 10 degrees further back at the hold (`spine` -30 to -40) so the shoulder drops 0.05 m; the hands (mark z -0.20) then reach with a 20 degree elbow.                                                       |
| `seated-rotation`      | 119 to 148 mm    | Arm is straight (elbow -1), shoulder y 0.65, wrist y 0.17 and 0.21 m behind the shoulder: 0.53 of 0.53.                                                                    | Either bring the hand mark from 0.29 m behind the pelvis to about 0.10 m (the arm then points more downward), or lower the shoulder 0.11 m with 15 more degrees of back lean.                                                 |
| `heel-sit-lean-back`   | 157 to 243 mm    | Arm is straight (elbow 1), shoulder y 0.70, wrist y 0.18: the hand is 0.53 from the shoulder with the floor 0.18 m further down.                                           | The trunk must lean to about 60 degrees from vertical (now about 32): `spine` -25 to about -45 and `pelvis` -10 to -20 at the hold, so the shoulder ends at 0.55 m or lower.                                                  |
| `inchworm`             | 58 mm            | At "Walk the feet back toward the hands" the shoulders are 0.23 m ahead of the wrists (shoulder z 1.12, wrist z 0.89), so a flat palm needs 82 to 86 degrees of extension. | Stop the shoulders at no more than 0.05 m past the hands: move the stage-3 root back about 0.15 m (`baseZ` 0.71 to about 0.56 in `precision.ts`) and raise the pelvis so the legs still reach. Then flatten the stage-3 palm. |

`lunge-with-rotation` is the same kind of case: the hands at 0.55 m ahead reach the floor (`check:physics` `reach`) but need 80 degrees of extension; leaning to 0.61 m gives 76 but loses the floor by 33 mm. It needs a lower trunk at its first beat.

## Not done here

- Ulnar deviation reaches the solver's 33 degree end in `downward-dog`, `thread-the-needle`, `inchworm`, `lunge-with-rotation` and `childs-pose`, and rose from 19 to 31 in `pigeon` with the lean. All sit inside the shared `LIMITS` (38) but beyond the comfortable 30. A fix needs the elbow swivel in `reachArm`, not a mark.
