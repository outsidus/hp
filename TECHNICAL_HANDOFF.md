# Freestyle Ski Off-Axis 3D Visualization — Technical Handoff

This document is written for another AI coding assistant (Claude, Codex, Gemini, etc.) that needs to
continue work on this project without prior conversation context. It describes what the project is,
how it is built, every physical/geometric assumption baked into it, and what is still unresolved.

## 1. What this project is

A single-file, self-contained **Three.js (WebGL) r128** browser visualization comparing five freestyle
skiing off-axis rotation tricks — **cork 720, rodeo 540, misty 720, bio 720, flatflip 720** — across two
terrain contexts:

- **Kicker mode**: a slopestyle/big-air jump (in-run → kicker ramp → gap/bank → landing slope).
- **Pipe mode**: a halfpipe (flat bottom → curved transition → near-vertical wall → lip/deck),
  height-adjustable, alternating left/right wall each loop.

The user drives an animated rigid-body skier (simple box/FK rig, not skinned mesh) through a looping
`p ∈ [0,1]` progress parameter, selecting trick, grab, camera angle/zoom, speed, and (in pipe mode)
pipe height.

There are **two synchronized copies of the same logic**:

1. **Live chat widget** — rendered via an internal `show_widget` tool call (HTML mode), re-issued as a
   new "vNN" every time it changes. Not a persistent file; it only exists in the chat transcript.
2. **Downloadable standalone file** — a full `<!DOCTYPE html>` document the user can open directly in a
   browser. This is the file that matters for continuity.

**Both must be kept in sync by hand** — there is no shared source file; every change was applied twice
(once to the widget's HTML/JS string, once to the standalone file) via targeted string edits. This is
the single most error-prone part of the workflow: if you change one, grep the other for the same
function/constant and mirror the change.

## 2. File locations

All paths below are as of the last session, saved into the user's requested directory:

```
~/Documents/HalfPipe/
  freestyle_offaxis_3d.html   <- the deliverable (open directly in a browser)
  verify/verify.js            <- Node.js clipping-verification harness (see §12)
  TECHNICAL_HANDOFF.md         <- this file
```

`verify.js` requires the `three` npm package (`npm install three` in that directory) — it is **not**
loaded via CDN; it uses the real npm build to replicate the exact FK/quaternion math in Node so clipping
can be checked numerically instead of by eyeballing the render.

The live widget has no file path; if you need its current source, re-derive it from the standalone file
(they are near-identical except for: CSS using `var(--bg-accent)` etc. instead of literal hex colors,
Tabler icon `<i>` tags instead of `II`/`▶` text on the play button, and `button.active` class toggling
via inline style properties instead of `classList.toggle('active', ...)`).

## 3. How to verify changes

Never trust visual inspection alone for "does the ski clip into the snow/wall" questions — hand-derived
trigonometry has been wrong before in this project. Always:

1. Edit `verify/verify.js` (a trimmed-down Node reproduction of the FK rig + terrain, no rendering).
2. `cd verify && node verify.js`
3. Read `global min clearance` (world-space skier-ski-point Y minus terrain Y at that ski point's world
   X/Z, minimum over both legs × 3 sample points per ski × all 5 tricks × 201 samples of `p` per mode).
   Values ≥ 0 mean no clipping. Small negative values (roughly -0.05 to -0.25) have been treated as
   "essentially imperceptible" throughout this project and accepted as a known rigid-body-approximation
   limitation. Large negative spikes (> -0.5) indicate a real bug and must be fixed before shipping.
4. Only after `verify.js` looks acceptable, port the same constant/formula changes into both the widget
   and the standalone file, then re-run a quick `node -e "new Function(extractedScript)"` parse check
   on the standalone file (see the `PARSE OK` pattern used throughout this session) to catch syntax
   errors before presenting the file to the user.

## 4. Kicker (slopestyle/big-air) terrain

```js
const K = Math.tan(degToRad(18));                 // landing slope: 18 deg
const TAKEOFF_K = Math.tan(degToRad(16));         // lip tangent: 16 deg upward
const LIP_H = 2.35, RAMP_START = -15.5, RAMP_END = -5.5, GAP_END = -2.0, LAND_X = 9;
function groundY(x){
  if (x < RAMP_START) return 0;                    // flat in-run
  if (x < RAMP_END) {                               // cubic Hermite ramp, flat start -> 16 deg lip
    const len = RAMP_END-RAMP_START;
    const u = (x-RAMP_START)/len;
    const h01 = 2*u*u*u - 3*u*u + 1;
    const h10 = u*u*u - 2*u*u + u;
    const h11 = u*u*u - u*u;
    return (1-h01)*LIP_H + h10*0*len + h11*TAKEOFF_K*len;
  }
  if (x < GAP_END) return LIP_H + TAKEOFF_K*(x-RAMP_END); // airborne-only gap extension
  return LIP_H - K*(x-GAP_END);                     // landing starts filled at lip height
}
```

`groundY` is the **pure physics function** (used for the skier's flight/landing math and for
`verify.js`'s clipping check) and is defined on the full real line, including the `[RAMP_END, GAP_END]`
gap region — the skier is always airborne there so nothing ever touches it.

**Visual-only difference**: the kicker's 3D mesh is built as **two separate solid shapes** — one for the
in-run+ramp (`x` up to `RAMP_END`), one for the landing zone (`x` from `GAP_END` onward) — with a
genuine gap of empty space between them (no floor mesh drawn there at all). The landing zone now starts
at `GAP_END` at full `LIP_H`, so the upper landing deck is visibly filled with snow instead of looking
hollow/empty. This was a deliberate correction: a real slopestyle kicker is a **raised mound/ramp
structure**, and the "bank/gap" is open air between two separately-built raised features, not a dip.

Flight trajectory:

```js
const AMP_K = 4.2; // hop amplitude, lower than old 9.5 to avoid a sudden vertical pop
function hop(p){ const sf = clamp01((p-0.12)/0.76); return AMP_K*4*sf*(1-sf); }
function xKicker(p){ /* piecewise: slow in-run, fast ramp-to-landing sweep, slow landing roll-out */ }
function computeKicker(p){
  const sf = clamp01((p-0.12)/0.76);       // 0 at takeoff, 1 at landing
  const inFlight = p>0.12 && p<0.88;
  const x = xKicker(p);
  const baseY = inFlight ? lerp(groundY(RAMP_END), groundY(LAND_X), sf) : groundY(x);
  return { x, y: baseY+1.42+hop(p), z:0, sf, inFlight };
}
```

`1.42` throughout this project is the approximate hip-height offset above the ski/ground contact point
(this rig has no separate "ground contact" solve — it's a fixed vertical offset from a parametric
position curve, corrected for wall angle in pipe mode — see §6).

## 5. Halfpipe terrain

The pipe cross-section (in the Y-Z plane, extruded uniformly along X, the down-the-run axis) is built
from four pieces, all **self-similar in a single `heightK` scale factor** (0.6–1.6, user-adjustable via
a slider) so that every angle in the model stays constant regardless of chosen pipe height — this was
important because clipping-safety was tuned against specific angles and must not silently drift when
the user resizes the pipe.

```js
WALL_H_BASE = 7.5, FLAT_HALF_BASE = 3.2, WALL_LEAN_DEG = 24, TRANS_R_BASE = 6.5
WALL_SLOPE_RAD = degToRad(90 - WALL_LEAN_DEG)   // wall's angle from HORIZONTAL = 66 deg
WALL_H()      = WALL_H_BASE * heightK            // total pipe height (flat bottom to coping/lip)
FLAT_HALF()   = FLAT_HALF_BASE * heightK         // half-width of the flat bottom
TRANS_R()     = TRANS_R_BASE * heightK           // radius of the curved transition arc
TRANS_A()     = FLAT_HALF() + TRANS_R()*sin(WALL_SLOPE_RAD)   // |z| where transition meets straight wall
TRANS_Y()     = TRANS_R()*(1-cos(WALL_SLOPE_RAD))             // height at that point
COPING_A()    = TRANS_A() + (WALL_H()-TRANS_Y())/tan(WALL_SLOPE_RAD)  // |z| of the lip/coping edge

function pipeY(z){
  a = |z|
  if (a >= COPING_A()) return WALL_H();                       // flat deck beyond the lip
  if (a >= TRANS_A())  return TRANS_Y() + (a-TRANS_A())*tan(WALL_SLOPE_RAD);  // straight wall
  if (a >= FLAT_HALF()) { theta = asin((a-FLAT_HALF())/TRANS_R()); return TRANS_R()*(1-cos(theta)); } // circular arc, tangent-matched at both ends
  return 0;                                                    // flat bottom
}
```

This is a **simplification of a real competition halfpipe**. Real pipes (FIS/US Open spec) have the
transition curve start tangent-flat at the bottom and reach **full vertical (90°)** exactly at the lip,
with no separate straight-leaned segment. This model instead uses a gentler `WALL_LEAN_DEG = 24`
(i.e. the wall is 24° off vertical, not fully vertical) per an explicit user request, with a **circular
arc transition tangent-matched to that 24°-leaned straight wall** (not to true vertical). This was a
deliberate, discussed simplification — if a future request asks for a fully vertical wall, set
`WALL_LEAN_DEG = 0` and re-verify (expect this to reduce, not increase, the yaw/clipping tension
described in §7, since a fully-vertical wall's cross-section is even more planar over more of its
height).

Terminology (explained to the user on request, keep consistent going forward):

- **바텀 / Bottom**: the flat floor between the two walls (`|z| < FLAT_HALF()`).
- **트랜지션 / Transition**: the curved arc connecting bottom to wall (`FLAT_HALF() ≤ |z| < TRANS_A()`).
- **월·버티컬 / Wall/Vertical**: the straight, steep upper section (`TRANS_A() ≤ |z| < COPING_A()`).
- **립 / Lip**: the top edge, at `|z| = COPING_A()`.
- **플랫폼·데크 / Platform/Deck**: the flat area beyond the lip (`|z| ≥ COPING_A()`), height `WALL_H()`.
- **코핑 / Coping**: near-synonym for lip; strictly the physical edge structure itself.

`pipeSlopeAngle(z) = -atan((pipeY(z+d)-pipeY(z-d))/(2d))`, numeric derivative, `d=0.05`. This is used both
for orienting the skier while riding the wall (see §6) and for the mesh-fill/label logic.

The halfpipe is not world-level. `PIPE_SLOPE_DEG = 18` gives the down-pipe fall line, and the actual
surface height is `pipeWorldY(x,z) = pipeBaseY(x) + pipeY(z)`. Mesh vertices, stripe lines, skier
positions, and verification terrain checks must all use `pipeWorldY` for pipe mode. The surrounding
slope guide plane uses the same slope so it reads as the mountain surface the pipe is cut into, not as
a separate reference object.

The pipe run shows **one selected wall per loop**, controlled by `pipeSide` (`-1` = left, `+1` = right).
`p ∈ [0,1]` runs 0→1 through: wall-ride/drop-in → flight → wall-ride/landing exit, using a fixed
fraction `G0 = 0.24` for each wall-ride leg (so flight occupies the middle `1-2*G0 = 0.52`).
Normal drop-in should face forward on both walls. Intentional backward entry should be modeled as a
separate switch variant, not by reusing the default pipe yaw signs.

```js
LEAVE_A_OFF = 0.5, DRIFT_BASE = 0.3, AMP_P_BASE = 6, START_A_BASE = 0.9, PIPE_RAIL_CLEARANCE = 0.28
LEAVE_A() = COPING_A() - LEAVE_A_OFF*heightK      // takeoff point: just below the literal lip
LAND_A()  = LEAVE_A() + DRIFT_BASE*heightK        // landing point: slightly further out than takeoff
```

**Why `LAND_A() ≠ LEAVE_A()`**: an explicit, heavily-emphasized user physics requirement was that during
an air, **vertical velocity should hit zero at the apex but lateral (across-pipe) velocity must not** —
i.e. the skier keeps drifting sideways throughout the whole air, landing at a different point than they
took off from, not a symmetric up-and-back arc. The flight trajectory implements this directly:

```js
// during flight (inFlight branch of computePos):
z = side * (-leaveA - drift*sf)                                     // LINEAR in sf -> constant lateral velocity
endpointLift = PIPE_RAIL_CLEARANCE*heightK*(1 - 4*sf*(1-sf))         // keeps lip/deck transition clear
y = pipeY(leaveA) + (pipeY(landA)-pipeY(leaveA))*sf + AMP_P()*4*sf*(1-sf) + 1.42 + endpointLift
```
(`sf` is 0→1 progress through the flight only, `AMP_P() = AMP_P_BASE*heightK`.) Do not "fix" this back to
a symmetric sinusoidal sweep — that was the pre-fix behavior and was explicitly rejected.

While wall-riding (not in flight), the skier's **position** is offset from the wall-contact point along
the wall's own normal direction (not a naive vertical `+1.42`), so the body stays flush against a
steeply-leaned wall instead of floating straight up off it:

```js
ang = pipeAngleCap(zc)              // true wall tangent angle at contact point zc, capped to [-1.3, 1.3] rad as a safety net
y = pipeY(zc) + (1.42+PIPE_RAIL_CLEARANCE)*cos(ang)
z = zc + (1.42+PIPE_RAIL_CLEARANCE)*sin(ang)
```

This was a hard-won fix: capping the *orientation* angle while still positioning the character at the
*exact* uncapped-curve height reliably reintroduces clipping — position and orientation must be
mutually self-consistent, always derived from the same effective angle. Keep this principle in mind for
any future terrain/orientation tuning.

## 6. Skier rig (forward kinematics)

Plain `THREE.Group`/`Object3D` hierarchy, boxes for limbs (no skinning):

```
skier (Group)                          <- position + full orientation quaternion set here every frame
├── upper (Group)                      <- torso/head; upper.rotation.z used for waist bend
│   ├── torso box, chest-stripe box, head sphere, visor box
├── legL = { hip (Group, z=+0.16), knee (Group, z=-0.65 local to hip) }
├── legR = { hip (Group, z=-0.16), knee (...) }
│   (each knee has: shin box, ski box W=1.9 local-X (length) x H=0.06 x D=0.13 local-Z (width),
│    plus a small orange tip-accent box near local x=1.15)
├── grabArm, counterArm                <- dynamically resized/oriented boxes, endpoints recomputed every frame
```

Leg pose: `hip.rotation.z = tuck*HIP_COEF (1.5)`, `knee.rotation.z = -tuck*KNEE_COEF (2.6)`, where `tuck`
is 0 while wall-riding/grounded on the kicker's ramp (straight legs, matches how a rider actually stands
on a surface) and follows an asymmetric envelope `min(1, sf*4.6, (1-sf)*2.1)` during flight (legs tuck in
fast after takeoff, extend more gradually before landing). `upper.rotation.z = -tuck*0.5` gives a
waist-bend during tucked flight for realism.

**Ski clipping check points** (local to each `knee` Group): tail `(-0.90,-0.72,0)`, mid `(1.00,-0.72,0)`,
far tip `(1.31,-0.69,0)`. These three points per ski × 2 skis are what `verify.js` transforms by
`knee.matrixWorld` and compares against terrain height.

## 7. Orientation system — THE MOST IMPORTANT SECTION

Orientation is built every frame as a composed quaternion:

```js
qTmp = qT * qS * qO * qLean
```

- **`qT`** — the "grounded lean" quaternion. While `!pos.inFlight`, this is set directly from the local
  terrain tangent angle (kicker: `eu.set(0,0,groundSlopeAngle(x))`, Z-axis pitch, since kicker's slope is
  along the direction of travel; pipe: `eu.set(pos.ang,0,-PIPE_SLOPE_RAD)`, combining wall roll with the
  down-pipe fall-line pitch). While `inFlight`, `qT` instead carries the trick's own tilt axis
  (`t.tx`,`t.tz`, scaled by `tiltScale`), **hard-switched, never blended** with the ground angle — an
  earlier attempt to blend ground-angle-while-landing with trick-tilt caused severe clipping (up to
  -2.9) because the wall's curve steepens much faster near the coping than a blended interpolation
  tracks. The only exception: a small **linear lerp of the wall-tangent angle between the takeoff point's
  angle and the landing point's angle**, added on top of the trick tilt throughout flight, so orientation
  is continuous at both the takeoff and landing instants instead of snapping. This is *not* the general
  direction-of-travel yaw described below — it only affects the roll/pitch component, not yaw.

- **`qS`** — combines the selected actual air spin (`degToRad(animationSpinFor(cur) * sf * spinSign)`)
  with the **direction-of-travel yaw** (`computeYaw(pos)`, additive, in radians) into one Y-axis rotation.
  `animationSpinFor(cur)` is the selected SS/big-air reference spin and does **not** add the pipe `+180°`.
  The pipe `+180°` is a naming/display convention only (`displaySpinFor`) because normal pipe entry and
  exit directions are opposite. This distinction prevents low-rotation HP tricks such as pipe cork 540
  from visibly over-rotating. Basic pipe riding has explicit exceptions: `straightair` displays as
  pipe 180 with `pipeActualSpin:0`, `alleyoop` uses `pipeSpinDir:-1` and no display `+180`, and
  `airtofakie` uses `pipeSwitchExit` to ride out switch after a no-spin air. `spinSign` is
  `(t.ssSpinDir || 1)` for kicker and `pos.side * (t.pipeSpinDir || 1)` for pipe.

- **`qF`** — an additional Z-axis flip quaternion for basic `backflip` / `frontflip` tricks:
  `qF.setFromAxisAngle(Z, degToRad((t.flip||0)*sf))`. Most off-axis tricks still rely on `qT`/`qO`; basic
  flips use `flip:360` for backflip and `flip:-360` for frontflip in this visual coordinate system.

- **`qO`** — the trick's flip/invert offset axis (`t.off`, `t.oz`, scaled by `tiltScale`).

- **`qLean`** — a small Z-axis lean toward the current grab's side, scaled by `grabAmt` (see §9).

### 7.1 The direction-of-travel law (most recently added, most fragile)

**Explicit user-stated rule**: whenever the skier is grounded (not airborne), body and skis must point
*exactly parallel* to the true instantaneous direction of travel — never simply "down the fall line."
During air, the trick's own rotation governs orientation freely (no constraint).

- **Kicker**: direction of travel is always the fall line (world +X), so this is automatically satisfied
  with **zero added yaw** — no special-casing needed, `computeYaw` returns 0 for kicker.

- **Pipe**: this was the hard part. A real halfpipe rider's board points **primarily across the pipe**
  (world Z — lip to bottom to the opposite lip), not down its length (world X) — the opposite intuition
  from a kicker, and initially implemented backwards (an earlier version had the ski always facing X,
  which is wrong and was explicitly corrected by the user). The current implementation computes the
  **exact analytic tangent** of the wall-ride schedule (which is piecewise-linear in `p`, so the tangent
  is a closed-form constant per ascending/descending leg — no finite-difference noise):

	  ```js
	  function yawMagFull(leaveOrLand){ return atan((leaveOrLand - START_A_BASE*heightK) / (0.5*G0*7)); }
	  function yawMag(pos){ return yawMagFull(pos.ascending ? LEAVE_A() : LAND_A()); }
	  function computeYaw(pos){
	    if (mode==='kicker' || pos.inFlight) return 0;
	    return pos.yawSign * yawMag(pos);
	  }
	  ```
	  `pos.yawSign` is `+side` while ascending/drop-in, `-side` while descending/landing exit (derived analytically from the sign
	  of `dz/dp` in each branch, not from noisy numerical differencing — an earlier finite-difference
	  approach produced wild sign flips exactly at the flight apex, where the true `dz/dp` passes through
	  zero and floating-point noise dominates the sign).

	  There is no longer a `curveSafety` yaw reduction and no flat-bottom drift/ease. The user's latest
	  requirement was stricter: if the skier is touching snow, the skis must stay parallel to the actual
	  travel line like rails. The rigid-ski clearance issue is handled by `PIPE_RAIL_CLEARANCE` and a small
	  flight endpoint lift, not by pointing the skis away from the true direction.

  **Flight has yaw = 0** — deliberately. The user's own framing ("에어의 동작일 때는 자유롭게") exempts
  air from the law entirely, and multiple earlier attempts to extend a large yaw into flight (to avoid a
  visible "snap" at the takeoff/landing instant) reliably reintroduced severe clipping (the rigid ski's
  tip swinging across the sharp lip/deck corner while the character's center-of-mass height hadn't yet
  caught up) — this was tried and reverted **repeatedly**; do not re-attempt without first reading §12
  and re-running `verify.js`, and expect it to be genuinely hard given the current wall-normal position-
  offset formula (§5) was only ever designed to be self-consistent under pure roll, not roll+yaw combined.

	  Current verification across every selectable spin reports **kicker -0.093, pipe -0.133**. These are
	  small rigid-body approximation residuals, in the "essentially imperceptible" range used throughout this
	  project. If `LEAVE_A_OFF`, `TRANS_R_BASE`, `PIPE_RAIL_CLEARANCE`, the flight endpoint lift, or selectable
	  spin ranges are changed, always re-run `verify.js`.

## 7.2 Update: landing/takeoff yaw no longer snaps, and pipe shows one hit per side

Two follow-up corrections were made after §7.1 shipped:

**Landing/takeoff continuity (superseded — see §7.4).** The user observed the wall-ride yaw was still
changing "a lot, sometimes suddenly" right after landing. First attempt: ramp `yawMag(pos)` from `45°` at
the flight boundary up to the full analytic magnitude over the first 40% of wall-ride distance. **The user
explicitly rejected this as a misreading of the rule** — see §7.4 for the corrected model and why. Do not
reintroduce a distance-based ramp; §7.4 is the current, correct design.

**One hit per side, no auto-alternation.** The user pointed out that a trick's landing orientation often
can't flow directly into another named trick on the opposite wall — chaining both walls in one
continuous loop (the original design) produces an unrealistic or jarring transition across the flat
bottom. Fix: removed the `phase(p)` side-alternation entirely. `computePos` now uses a single, persistent
`pipeSide` variable (`-1`=left, `+1`=right) for the *entire* `p ∈ [0,1]` cycle — one drop-in, one wall-ride
up, one trick in the air, one landing, one wall-ride down, then it loops back to the same side. A
`#sideRow` button pair ("왼쪽 벽에서 드롭인" / "오른쪽 벽에서 드롭인", pipe-mode-only, mirrors the
mode-toggle button styling) lets the user pick which wall to preview; switching sides resets `prog` to 0.
If re-adding a "ride both walls continuously" mode in the future, treat it as a distinct third option
rather than reverting this one — the single-side view was an explicit, deliberate simplification, not a
bug fix to undo.

## 7.3 Camera panning

Originally the camera only orbited (`camTheta`/`camPhi` drag) and zoomed (`zoomK` via wheel/pinch) around
a fixed per-mode target point. The user reported the pipe's air maneuvers were getting clipped out of
frame because the view was anchored too low. Fix: introduced `panX/panY/panZ` (world-space offset added to
the mode's `baseTarget()`) and a `panBy(dxPix, dyPix)` helper that converts screen-space drag deltas into
world offsets along the camera's own current right/up vectors (`applyQuaternion(camera.quaternion)` on
unit X/Y), scaled by the current view distance so the pan feels consistent at any zoom level. Input
mapping: left-drag still orbits (unchanged); **right-click drag** (`contextmenu` prevented) or
**shift+left-drag** pans; **two-finger touch drag** pans (tracked via the pinch midpoint) while pinch
distance still zooms, simultaneously. A "reset view" button (`resetView`, next to the play button) resets
`camTheta/camPhi/zoomK/panX/panY/panZ` to defaults. `baseTarget()` also raised the pipe mode's default
target height (`ty`) from `3.6` to `5.4` to give more headroom for airs by default, independent of manual
panning.

## 7.4 Update: ski-as-train-rail — full rail yaw whenever grounded

The 40%-of-distance ramp in §7.2 was an incorrect reading of the user's rule. A later flat-bottom
`BOTTOM_DRIFT = 30°` ease was also removed after the user clarified the stricter rule: *if it is not an
air trick, the skis must stay parallel to the plate/travel direction like train rails. Landing can point
backward when needed; that is switch riding.*

Corrected model (implemented in `verify.js` and `freestyle_offaxis_3d.html`):

```js
function yawMagFull(leaveOrLand){
  return atan((leaveOrLand - START_A_BASE*heightK) / (0.5*G0*7));
}
function yawMag(pos){
  return yawMagFull(pos.ascending ? LEAVE_A() : LAND_A());
}
```

- **Whenever grounded**: yaw is a hard constant equal to the full analytic "rail" angle for that leg. No
  ramping, no `curveSafety`, no flat-bottom easing.
- **During air**: yaw returns to the trick spin (`computeYaw` returns 0), so the named trick can move
  freely.
- **At landing**: the trick's final spin may leave the skier facing backward relative to the rail
  direction. This is allowed and intentionally reads as switch riding rather than being forced forward.

**Known limitation, stated plainly for whoever picks this up next**: the magnitude of that landing-instant
snap is not independently verified to be ≤45° for every trick — it depends on where the trick's own spin
happens to leave the character's facing at `sf=1`, which is fixed per named trick (`cork`/`rodeo`/etc.) and
not currently adjusted to land on-angle. Making the snap magnitude itself provably bounded would require
either varying each trick's spin/off parameters per landing target, or giving flight some small yaw of its
own that approaches the wall's locked value by `sf=1` (so touchdown is nearly seamless). Be careful with
that, because current behavior intentionally treats air as free.

Re-verified after basic flips, display-only pipe `+180°`, and pipe wall visibility controls:
`kicker -0.093`, `pipe -0.133`.

## 8. Camera & controls

`camTheta`/`camPhi` (orbit angles, drag-controlled via pointer events) and `camR` (base distance,
different per mode) combine with a user-adjustable `zoomK` (mouse wheel `deltaY`, or two-finger pinch on
touch) to position the camera:

```js
R = (mode==='pipe' ? camR*2.6 : camR*1.85) * zoomK
camera.position.set(tx + R*sin(camPhi)*sin(camTheta), ty + R*cos(camPhi), tz + R*sin(camPhi)*cos(camTheta))
```
`zoomK` is clamped to `[0.35, 2.5]`. Fullscreen toggle (`applyBig`) tries `element.requestFullscreen()`
(wrapped in try/catch, since the sandboxed chat-widget iframe may block it) and falls back to just
resizing the canvas taller; listens for `fullscreenchange` to stay in sync including ESC-key exits.

Lighting: one ambient + three directional lights (`dl`, `dl2`, `dl3` from different angles) — a single
key light left one side of the pipe's interior rendering visibly dark; the fix was adding fill lights
from the opposite side and above, not a normals fix (the geometry/winding was fine).

Pipe visibility controls:

- `pipeSlopeToggle`: shows/hides orange fall-line guide lines and arrows on the surrounding slope plane so
  the down-pipe slope is visible even when the pipe walls dominate the view.
- `pipeNearToggle`: makes whichever pipe wall is closest to the current camera side translucent
  (`opacity=0.24`) so bottom-up or low camera angles can see through the near wall.
- `pipeFarToggle`: hides the wall not used by the selected one-hit path. The active wall sign is
  `-pipeSide` because `pipeSide=-1` rides the `+z` wall and `pipeSide=+1` rides the `-z` wall.

Implementation detail: the pipe surface is now split into `pipeMeshL` and `pipeMeshR` instead of one
combined `pipeMesh`, so wall visibility can be controlled independently. Blue wall/section markings are
also split into `pipeStripesL` and `pipeStripesR`; when the idle wall is hidden, the active wall's blue
cross-lines and lip line must remain visible. `updatePipeVisibility()` should be called after camera
movement, side changes, mode changes, and pipe rebuilds.

## 9. Tricks and grabs

`TRICKS` maps each trick axis to `{ name, pipeName, defaultSpin, spins, tx, tz, off, oz, flip, pipeDisplaySpin, pipeActualSpin, pipeSpinDir, pipeNoDisplayOffset, pipeSwitchExit, ssSwitchExit, note }`.
The page supports Korean/English UI via `currentLang`. Browser language initializes it
(`navigator.language` starting with `ko` uses Korean; otherwise English), and the `#lang-ko` /
`#lang-en` buttons call `applyLanguage(lang)`. Static UI strings live in `STATIC_KO` / `STATIC_EN`;
competition rules use the captured original `RULES_KO` HTML plus `RULES_EN`; trick and grab objects carry
`enName`, `enPipeName`, `enNote`, and `enDesc` fields where needed. Any new visible string should go
through this language path rather than being hard-coded into update functions.
`spins` are **actual air rotation values**, shared by SS and HP animation. Pipe mode has a separate
display label that adds `180°` for named spin tricks:

```js
displaySpinFor(k) = selectedSpinSS[k] + (mode === 'pipe' && selectedSpinSS[k] > 0 ? 180 : 0)
animationSpinFor(k) = selectedSpinSS[k]
```

This encodes the user-requested convention that a pipe trick is often named with an extra `180°` compared
with the equivalent slopestyle jump because pipe entry and exit directions oppose each other, while avoiding
the earlier bug where the skier actually rotated the extra `180°` in the air. Example: actual `360°` air
spin displays as pipe `540°`; actual `cork 1080` displays as pipe `double cork 1260`. The UI exposes a
`#spinSelect` dropdown per trick, and button labels update to show the mode-specific display name.

Current axes and SS-reference spin ranges:

- `straightair`: SS straight air; in pipe displays as `파이프 180` with no actual air spin.
- `upright`: 180, 360, 540, 720; upright spin. In pipe, normal direction is high side to low side.
- `alleyoop`: 180, 360, 540; reverse pipe spin direction, low side to high side, with no display +180.
- `airtofakie`: no spin; pipe air-to-fakie and SS switch-landing air use switch ride-out.
- `cork`: 360, 540, 720, 900, 1080, 1260, 1440; display labels become double cork at 1080+ and triple
  cork at 1440+.
- `rodeo`: 360, 540, 720, 900, 1080.
- `misty`: 540, 720, 900, 1080, 1260; display label becomes double misty at 1080+.
- `bio`: 540, 720, 900, 1080, 1260.
- `flatflip`: 360, 540, 720, 900, 1080.
- `dspin`: 360, 540, 720, 900, 1080; display label becomes double D-spin at 1080+.
- `whiskey`: 180, 360, 540, 720; included mainly for halfpipe/sideflip-style explanation.
- `backflip`: 0, 180, 360; uses `flip:360`, with optional twist.
- `frontflip`: 0, 180, 360; uses `flip:-360`, with optional twist.

Landing labels are based on the selected SS reference spin: `spin % 360 === 180` is shown as switch
landing/fakie, otherwise forward landing. This is how SS `rodeo 540` can remain a switch/fakie landing
while the pipe version displays as `rodeo 720`.

`GRABS` (10 entries: none, safety, mute, tail, japan, blunt, critical, nose, truck, stalefish) each carry
a local-space target point `tgt` for the grabbing hand, a `side` (which way the counter-arm/body-lean
goes), and a Korean description. `DEFAULT_GRAB` maps each trick to its most natural grab, auto-selected on
trick change (user can override via the `<select>`).

Grab arm reach and body lean both follow an envelope `grabAmt = min(1, (sf-0.08)*3.2, (0.92-sf)*3.2)`
(zero at takeoff/landing, full through the middle of the air) — this only applies during flight; grabs
are not relevant on the ground.

## 10. What has NOT been done / open requests

- No attempt has been made to unify the widget and file into one source — every future change must be
  applied twice by hand (see §1). Consider proposing this to the user if the file grows further.
- The direction-of-travel law's flight-time discontinuity (§7.1) is accepted but not elegant; a cleaner
  fix would likely require reworking the wall-normal position offset to account for combined roll+yaw
  (see the "Known residual" paragraph) rather than patching yaw magnitude alone.
- No automated regression test suite beyond `verify.js`'s clipping check exists — there is no check for,
  e.g., "does the grab arm ever pass through the torso," "is the trick spin count exactly right," etc.
  These have only been checked by visual inspection.

## 11. Competition format and judging explainer

The standalone HTML now includes a static Korean explainer section under the 3D controls. It is based on:

- FIS World Cup Rules Snowboard / Freestyle / Freeski / Ski Cross 2026/27, section 2.7.
- FIS ICR Snowboard / Freestyle / Freeski / Ski Cross 2026/27, section 3500 competition formats.
- FIS Snowboard & Freeski Park & Pipe Judges Handbook, sections 8 and 9.

Key points encoded in the page:

- **SS / HP formats**: qualification and semifinal are generally best of 2; finals may be best of 2 or
  best of 3. In common language this is "2 run 1 best" or "3 run 1 best".
- **BA formats**: qualification is generally best of 2; semifinal/final are generally "2 best of 3", i.e.
  three jumps with two different counting trick types. Repeating the same trick type means only the
  highest repeated trick counts.
- **Overall Impression**: park and pipe judging uses 0-100 ranking-oriented OI. With 3-5 judges all scores
  count; with 6-7 judges the high and low are dropped and the middle scores are averaged.
- **SS SBS judging**: Trick/Section panels are recommended at 60% of the final score; Composition judges
  at 40%. Section scores evaluate assigned course features; composition evaluates the whole run.
- **BA DEAL analysis axes**: Difficulty, Execution, Amplitude, Landing. The D/E/A/L 1-10 values are
  analysis/graphics aids and do not replace OI.
- **HP DAVE analysis axes**: Difficulty, Amplitude, Variety, Execution. The D/A/V/E 1-10 values are
  analysis/graphics aids and do not replace OI.

The HP subsection is intentionally more detailed than BA/SS. It explains:

- Difficulty: rotation amount, axis, switch/alley-oop/direction, wall context, and linking hard tricks
  down the pipe.
- Amplitude: height above the lip, down-pipe travel, and maintaining height from first to last hit.
- Variety: left/right, switch, alley-oop, axis changes, grab changes, and avoiding repeated trick families.
- Execution: takeoff timing, air control, grab clarity, landing on the transition, speed preservation, and
  intentional switch riding after backward landings.

Keep the explainer concise enough to sit below the visualization, but detailed enough that a viewer can
understand why HP is not just "BA tricks in a pipe".
