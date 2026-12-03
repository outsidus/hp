# Freestyle Ski Off-Axis 3D Visualization — Technical Handoff

Written for another AI coding assistant or developer who has to continue this project without the
earlier conversation. It describes what the project is, how the motion is modelled, which rules came
from the user, and what is still open.

## 1. What this project is

A single-file **Three.js (WebGL) r128** page that animates freestyle skiing tricks in two contexts:

- **Kicker mode (SS / big air)**: in-run → kicker (ramp to the lip) → gap over the table → landing slope → run-out.
- **Pipe mode (HP)**: flat bottom → transition → leaned wall → air → same wall → transition → flat bottom,
  one hit per loop on a wall the user picks. The pipe height is adjustable.

Either mode can also play a **combo**: up to 8 hits alternating between the two pipe walls, or 2
kickers in a row, where the way the skier lands (forward or switch) is the way they enter the next hit.

A simple rigid box skier (forward kinematics, no skinning) loops over a progress parameter `p ∈ [0,1]`.
The skier wears a bib: "225" on the chest and "한결" on the back (`bibPlane`, canvas textures).
The user picks trick, rotation size, forward or switch entry, grab, camera, speed, language
(Korean/English) and, in pipe mode, the wall the trick is done on, pipe height and wall visibility.

## 2. Files

```
freestyle_offaxis_3d.html   the deliverable; open directly in a browser (needs the three.js CDN)
index.html                  redirect to the file above
verify/verify.js            Node checks: clipping + continuity (see §8)
package.json                only dependency: three (npm), used by verify.js
TECHNICAL_HANDOFF.md        this file
TECHNICAL_HANDOFF.ko.md     Korean version of this file; keep the two in step
docs/fis/                   the three FIS documents the competition text cites, as downloaded PDFs,
                            with a README giving source URL, edition, size and page count
```

`node_modules/` is not tracked; run `npm install` before `node verify/verify.js`.

There used to be a second hand-maintained copy of the logic (a chat widget) and a hand-copied
reproduction of the math inside `verify.js`. Both are gone. **The HTML is the only source.**
`verify.js` extracts the two marked blocks from the HTML and runs them:

- `// ===== MOTION CORE BEGIN … END =====` — terrain, skeleton, motion tables, pose. No DOM, no rendering.
- `// ===== TRICKS BEGIN … END =====` — `NAMES` and `TRICKS`.

Keep those blocks self-contained (they may use `THREE` math classes only), or the verifier breaks.

## 3. The rule that drives the motion model

The user's requirement, in their words: the movement **before and after the air** matters a great deal;
the takeoff must not suddenly change speed, and the landing must not look like the clip stops and
restarts. The earlier parametric motion violated this badly (measured before the rewrite):

| | before | now |
|---|---|---|
| pipe: hip position jump at takeoff / landing | 2.22 units | 0 |
| pipe: heading snap at takeoff / landing | 85° | 0° |
| pipe: speed just after ÷ just before takeoff | 0.44 | 0.995 |
| kicker: speed just after ÷ just before takeoff | 0.24 | 0.999 |
| kicker: path direction change at the lip | 16° → 42° | none (tangent launch) |

So the motion is now **one continuous physical trajectory per mode**, not separate curves for
"riding" and "air" stitched together at fixed fractions of `p`. Do not go back to piecewise curves.

Other standing rules from the user (still honoured):

- **Rails**: whenever the skier is on snow, body and skis point exactly along the true direction of
  travel. In the air the trick rotates freely. Landing backward is fine: that is switch riding.
- **Pipe**: the skier must keep moving sideways through the apex and land at a different point than
  the takeoff — never a hang-and-return. This is now satisfied by the constant down-pipe velocity
  (the apex is passed at full down-pipe speed and the landing is further down the wall).
- **One hit per loop** in the single view, on the wall the user picked. Walls alternate only inside a
  combo, which the user builds explicitly (§4.5).
- The pipe wall is straight and leaned 24° from vertical; the pipe is cut into an 18° slope.

## 4. Motion model

Everything below lives in the MOTION CORE block. `GRAV = 1` and all times are internal units; playback
is normalised by the cycle time, so only ratios matter.

A motion is built once (`buildKickerMotion()` / `buildPipeMotion(side)`) into a table of samples
`{t, hip, fwd, n, a}` — time, hip position, direction of travel, surface normal, crouch angle — and
looked up by `sampleMotion`. It is rebuilt when the mode, the wall side or the pipe height changes
(`rebuildMotion()` on the page). `M.tTo` / `M.tLand` are the takeoff and landing times, `sf ∈ [0,1]` the
progress through the air.

The hip is always `contact point + D · surface normal`, where `D = stanceD(a)` is the hip height for
the current crouch `a` (thigh `+a`, shin `−a`, foot rotated back by `+a` so the ski stays flat).

### 4.1 Kicker

- **Terrain**: `groundY(x)` is the ground that is drawn, one solid from in-run to landing: flat in-run
  from `RUN_START`, ramp `RAMP_START..RAMP_END` up to the lip at `LIP_H = TABLE_H + KICK_H`, the steep
  back face of the kicker down to the table at `KICK_BACK`, the flat table at `TABLE_H` (the gap the
  skier flies over) to the knuckle at `GAP_END`, then the landing slope. The kicker is the part of the
  ramp above table height (`KICK_FRONT..KICK_BACK`), drawn as its own darker wedge on the base. Until
  this change the takeoff and the landing were two separate mounds at the same height with an open
  void between them; the landing (knuckle position and height, 18°) is unchanged, the lip is now
  `KICK_H = 1.05` above it and the gap is 5.0 long instead of 3.5.
  The ramp is a quintic with zero curvature at both ends (smooth entry from
  the flat, straight at the lip). Lip angle `TAKEOFF_DEG = 27` (it was 16; with a tangent launch a 16°
  lip gives almost no air, and the old code hid that with a vertical "hop" that did not match the lip).
  Landing slope 18°. `groundDy` is the analytic slope.
- **On snow**: speed from energy conservation, `v² = vin² − 2·g·y`.
- **Takeoff**: the hip leaves along the lip tangent at that speed, plus the **pop**: the legs are still
  extending as the skis leave the lip, and that extension rate (`crouchSchedule().Ddot0`) is added to
  the launch velocity along the surface normal. So the pop is in the legs and in the path at once.
- **Air**: a true parabola under `GRAV`.
- **Landing**: where the hip parabola meets the landing slope offset by the touchdown stance. The
  velocity component into the slope `vn` is absorbed by the legs (`landingCrouch`: a quick compression
  `vn·τ·exp(−τ/τc)` that releases), the component along the slope `vt` carries on, so the hip path has
  no kink. The skier then accelerates down the landing to `RUNOUT_X`.
- `vin` is solved by bisection so the touchdown is at `LAND_TARGET_X`.

### 4.2 Pipe

- **Terrain**: `pipeY(z)` / `pipeProfile(s)`. Flat bottom, a transition whose surface angle eases from
  0 to 66° with zero curvature at both ends (`PROFILE`, built once for `heightK = 1`), a straight wall,
  lip, deck. Every length scales with `heightK`, so all angles are the same at every pipe height.
  The transition used to be a circular arc; its curvature steps made the hip speed jump by about 20%
  where it met the flat and the wall.
- **On snow**: frictionless slide in the cross-section, `speed² = 2·g·(hApex − h)`, with a constant
  down-pipe velocity `vx`. The heading therefore curves naturally as the rider slows up the wall.
- **Air**: a wall leaned 24° cannot return a truly ballistic rider to the same wall (they would land
  on the deck), so the air is **the same sliding motion continued on the wall plane extended above the
  lip**. Takeoff and landing are simply where the contact point crosses the lip, and the path is
  smooth through both. On top of that the rider pops off the wall: the hip's distance from the wall
  plane follows an arc of height `PIPE_POP_BASE·heightK`; the leg extension at the lip supplies that
  velocity, and the closing speed at landing is absorbed by the legs, exactly as on the kicker.
- **Legs**: compress through the transition, extend up the wall, long at the lip; mirrored on landing.
- `skiLift(s)`: a rigid ski on a concave surface touches at its ends, so the boot sits slightly off
  the snow in the transition. This replaces the old constant 0.62 hover (`PIPE_RAIL_CLEARANCE`).

### 4.3 Orientation (`computePose`)

- **On snow**: `basisQuat(fwd, n)` — local +x along the travel direction, local +y along the true
  surface normal (including the pipe's down-slope tilt), then a yaw offset about local Y.
- **In the air**:
  `slerp(Q0, Q1b, sf) · Rx(tx·mir·ent·tilt)·Rz(tz·ent·tilt) · Ry(yaw0 + cone·sf) · Rz(flip) · R(off·mir, oz) · Ry((total−cone)·sf) · lean`,
  where `Q0` is the body frame at takeoff and `Q1b` the frame at landing with the natural turn removed.
- **Entry (`entryYaw`)**: `yaw0 = π` when the skier rides in switch (the `switchIn` argument of
  `computePose`; the caller decides it, see §4.5). `ent = −1` then turns
  the axis lean around with the body. `landsSwitch()` reads the ride-out facing off the same numbers
  and is what the UI label uses.
- **Mirror (`mir`)**: a spin the other way (`total < 0`: the left pipe wall, alley-oop, the kicker's
  reverse spin) is drawn as the mirror image of the trick, so rotations about the fore-aft axis change
  sign. A trick on the left wall is therefore the exact mirror of the same trick on the right wall.
- **Flip count (`flips`, `cone`)**: the off-axis lean peaks once per full turn of the `Ry` in the
  middle, and the ends are flattened by the tilt envelope, so a trick with `flips` lay-overs sweeps
  `flips + 1` turns there (`cone`); whatever is left of the spin is twist about the body's own axis.
  This is what separates double cork 1440 (2 lay-overs) from triple cork 1440 (3). Tricks without
  `flips` keep `cone = total`. The tilt envelope ramps faster for doubles and triples so the first
  and last lay-over are as deep as the middle one.
- **`totalYaw`** is the whole point of the orientation fix. On the kicker it is the selected spin. In
  the pipe the entry and exit headings differ by the **natural turn** `M.delta` (about 152°, through
  the downhill side). That turn is the real reason pipe tricks are named 180° larger than the same air
  on a jump. The in-air rotation is `delta + 180°·k`, with `k` chosen nearest to the trick's nominal
  rotation, so the skier always lands exactly on the rail direction, forward (`k` even) or switch
  (`k` odd). Examples at `heightK = 1`: straight air 152°, "pipe 360" 332° (lands switch), alley-oop
  180 −208°, air to fakie −28° (lands switch), cork "900" 872°.
  This supersedes the old `animationSpinFor` (display-only +180) and the hard yaw snaps.
- Normal pipe rotation turns toward the downhill side; alley-oop (`pipeSpinDir: -1`) turns uphill.
- Tilt and tuck envelopes are smoothstep-eased so their rate is zero at takeoff and landing. In the
  pipe they also wait until the skis are clear of the lip (`M.clearFrac`). Flips use a smootherstep:
  fully eased in the pipe, where they also hold for half of `clearFrac` at each end, and 80% eased on
  the kicker (slow while the body is long, fast while tucked).
- On the kicker, `airtofakie` ("Switch Air") rides switch from in-run to run-out. It used to snap
  180° at the landing instant.

### 4.4 Playback

`prog += dt · speed · (M.tLand − M.tTo) / (3.8 · C.T)`: an air keeps the same on-screen duration
regardless of how long the approach and run-out are, or how many hits the combo has. In a single
trick the air is about 48% (kicker) / 45% (pipe) of the loop.

### 4.5 Combos (`buildCombo`, `computeComboPose`)

What is played is always a combo `C = {segs, T}`; a single trick is a combo of one. Each segment is
`{M, ta, tb, t0, off, side, switchIn, item, trick, spin, grab}`: a time window `[ta, tb]` of a motion
table, shifted by `off`, starting at global time `t0`. `item` is the index of the trick in the list the
combo was built from (−1 for the drop-in). `computeComboPose(C, t, out)` finds the segment, calls
`computePose` (or `computeDropInPose`) and adds the offset; `out.seg` is the segment index.

- **Entry follows landing**: `switchIn` of a segment is `landsSwitch()` of the one before. `entryYaw`
  is now purely that state. The kicker's "Switch Air" forces a switch entry only as the first item
  (and in the single view, through `ridesInSwitch`); later in a combo it is ridden the way the skier
  arrives.
- **Pipe**: hits alternate walls (`side` flips each time) and are joined **on the centre line of the
  flat bottom**: every segment but the first starts at `M.tHalf`, every one but the last ends at
  `M.T − M.tHalf`. At that point both neighbours have the same position, velocity and stance (the
  landing crouch is faded to exactly `A_RIDE` there), and the down-pipe offset is carried in `off`.
  The pipe mesh is drawn as long as the run needs (`pipeX0`, `pipeX1`, set in `rebuildMotion`).
- **Pipe drop-in** (`buildDropIn`, 5th argument of `buildCombo`; the page always passes it in pipe
  mode, for a single trick too): the first segment, `dropIn:true`, `trick:null`. It starts on the deck
  **opposite the first hit's wall** and is ridden forward or switch as the first trick is entered, so
  nothing has to be chosen for it. The skier does not stand at the lip and hop in: they **ride down
  the deck beside the lip and ollie in at speed**. Three phases in one sample table:
  1. *Deck run* (`DROP_DECK_TIME`): down the deck parallel to the lip, about 0.5 on the deck side
     of it, speeding up from `DROP_START` of the final speed to `DROP_SPEED·√heightK`. Over the
     last `DROP_CARVE` the line bends in toward the lip so that the heading at the pop is already
     the takeoff direction, while the legs sink and extend
     (`crouchSchedule(DROP_CROUCH, DROP_EXT, DROP_SINK)`); the extension rate at takeoff is the pop,
     exactly as on the kicker.
  2. *Ollie* (`tHopA..tHopB`, flagged `pose.hop`: neither riding nor an air of a trick): a true
     ballistic flight of the hip, up and diagonally over the lip (about 0.49 of rise, 2.65 time
     units). The skis leave the deck `DROP_LIP_GAP` short of the lip. The legs tuck over the lip
     (`DROP_TUCK`) and reach for the wall.
  3. *Wall and flat*: the **ride-out path of a hit on that wall, replayed slower, plus the
     down-pipe speed carried in from the deck**. The replay rate starts at `r0 < 1` at the
     touchdown and reaches 1 on the centre line; the extra down-pipe speed `xe` fades as `(1−q)²`
     over the same stretch, so the first hit takes over at its normal speed and heading.
  The flight is solved backwards from the touchdown: the landing velocity is that of the wall phase
  at its start (`r0·VB` plus `xe` down the pipe), run back through the flight time, so the skier
  lands along their own line with nothing to absorb but the toned down crouch (`DROP_ABSORB`). `r0`
  follows from the pop and the height dropped, `xe` from the deck speed, and the touchdown time on
  the ride-out path is moved (bisection) until the takeoff point is `DROP_LIP_GAP` inside the lip.
  Steered, not energy-conserving, like the kicker connector. The drop-in is placed upstream so the
  first hit stays where a single hit is ridden, and the deck is `DECK_W` wide.
- **Kicker**: `buildKickerMotion(true)` appends the **connector**: past `RUNOUT_X` the landing slope
  eases back to level over `CONN_LEN` (`connectorY`, zero curvature at both ends) and becomes the
  in-run of the next kicker, `KICKER_DX` further on and `KICKER_DY` lower. `courseY(x, jumps)` is the
  ground of the whole course. On the connector the speed is steered from the run-out speed to the
  next in-run speed with a cubic (not energy-conserving: it stands in for friction / a speed check).
  The second kicker and the connector are the `kicker2` group; only two jumps are drawn.
- **Camera**: with more than one segment the camera target follows the skier along the course
  (`followX`, `followY` in `setCam`).

## 5. Skeleton

`makeSkeleton()` (core) returns `{root, upper, legs:[{hip, knee, foot}]}`; the page hangs boxes on
those groups, the verifier uses the bare groups. `applyPose` sets root position/quaternion and the
joint rotations. The `foot` group (ankle) is new: it lets the skier crouch on snow with the ski flat.
In the air `footRot` goes to 0 and the tuck pitches the ski with the shin, as before.

`SKI_POINTS` (foot-local) and `HEAD_POINT` are the points the verifier checks.

## 6. Tricks, labels, grabs

`TRICKS[k]`: `{name, enName, pipeName, enPipeName, tx, tz, off, oz, flip, defaultSpin, spins,
pipeDisplaySpin, pipeActualSpin, pipeSpinDir, pipeNoDisplayOffset, pipeSwitchExit, ssSwitchExit,
ssSpinDir, hideSpinLabel, flips, pipeSpins, pipeDefaultSpin, note, enNote}`.

- 15 tricks. `cork` (1 lay-over), `dcork` (2) and `tcork` (3) share one axis and differ in `flips`.
- `spins` are jump-equivalent values. `displaySpinOf` adds 180 in pipe mode for the label, so a pipe
  "540" is `upright` with spin 360. `pipeSpins` / `pipeDefaultSpin` give a trick a different list in
  pipe mode (double cork is 1080–1620 in both modes); always go through `spinsFor(trick, mode)` and
  `defaultSpinFor(trick, mode)`. `setMode` resets a size the new mode does not offer.
- Rotation sizes are a row of buttons (`#spinChips`, `setSpin`), not a dropdown, so every size of the
  selected trick is visible. Sizes: upright 180–1080, alley-oop 180–900, cork 360–1080, triple cork
  1440–1980 on the kicker.
- Switch entry is a toggle (`setEntry`, global `switchIn`) that applies to every trick in both modes;
  the label gets a "Switch" prefix and the landing text comes from `landsSwitch()`.
- Labels: `labelFor(k, spin, sw)`, `landingLabelFor(M, k, spin, sw)` and `describe(...)` take the
  trick, size, entry and wall as arguments, so the same code names the selected trick and each hit
  of a combo.
- **Combo builder** (`combos[mode] = {items, side, sw}`, `COMBO_MAX = {kicker: 2, pipe: 8}`): "Add
  current trick" appends `{key, spin, grab}`; the first item records the wall and entry selected at
  that moment. Clicking an item removes it. After every change `syncNextContext()` moves the wall and
  entry toggles to what the next hit will be, so the next trick is previewed as it will be ridden.
  "Play combo" / any manual selection (`preview()`) switches between combo playback (`comboOn`) and
  the single trick. While a combo plays, the description line and the highlighted item follow the
  hit being ridden. Combos are kept per mode, in memory only. `COMBO_SAMPLE` is the "Load example".
- `tx/tz` tilt the rotation axis, `off/oz` tilt the body off that axis, `flip` is a pitch flip in degrees.
- Tilt is defined relative to the **takeoff frame** in both modes (it used to be world-axis based in
  the pipe), so a cork off a pipe wall is tilted relative to the skier's own takeoff direction.
- `GRABS` (10) and `DEFAULT_GRAB` are unchanged; the grab arm and lean follow `grabAmt`.
- UI strings: `STATIC_KO` / `STATIC_EN`, `MODE_DESC`, `RULES_EN` (Korean rules come from the DOM).
  Any new visible string must go through `applyLanguage`.

## 7. Camera and view

Orbit (`camTheta`, `camPhi`), zoom (`zoomK`), pan (`panX/Y/Z`), reset button, fullscreen.
`defaultTheta()`: in pipe mode the camera sits across the pipe from the wall being ridden, so the
approach, takeoff and landing are seen from inside the pipe instead of from behind the wall. It is
applied on mode change, side change and reset.

Wall buttons (`side-left`, `side-right`) name **the wall the trick is done on**, as seen looking down
the pipe: left is −z (`pipeSide = 1`), right is +z (`pipeSide = −1`). They used to be labelled by the
drop-in wall, which was the opposite one. The description line under the buttons states the wall, the
real spin direction (left/right) and the landing.

Pipe visibility toggles (`pipeSlopeToggle`, `pipeNearToggle`, `pipeFarToggle`) and the split
`pipeMeshL/R`, `pipeStripesL/R` are unchanged.

### Canvas size and phone layout

The page has a device-width viewport and one function that sizes the canvas, `fitRenderer()` (run on
load, window resize, fullscreen change and the large-view button):

- Desktop: the 900×460 frame (`BASE_W`, `BASE_H`; 1.8× as tall in the large view), narrowed to the
  column when the window is smaller, so nothing is cropped.
- Phone layout (`narrowMQ`, `max-width: 700px`, the same breakpoint as the CSS): the canvas is as
  wide as the screen and `min(0.8·width, 44% of the window height)` tall (70% in the large view).
  The canvas and the playback row sit in `#stage`, which CSS moves above the controls (`order`) and
  pins to the top (`position: sticky`), so the view stays on screen while tricks are picked below.
  The trick buttons become a three-column grid and the rule sections start folded.
- Fullscreen: the whole screen.

A resize is skipped unless the width, layout or view mode changed (`fitKey`): on a phone the browser
bars slide in and out while scrolling and would otherwise resize the canvas all the time.
`camDist()` is the one place the camera distance is computed; on a canvas narrower than 900:460 it
stands further back (`CAM_FIT_POW`, capped at `CAM_FIT_MAX`) so the course still fits sideways.

Touch (`coarseMQ`, `pointer: coarse`, also switches the hint line to the touch wording): one finger
rotates, two fingers pan and pinch. The pointer handlers count the active pointers (`ptrs`) and
rotate only while there is exactly one; before that a pinch also fed both fingers into the rotation.

`smallisbest.github.io/freestyle` (repository `smallisbest/freestyle`, `index.html`) shows this page
in a full-window frame. That page needs its own device-width viewport, because the framed page
picks its layout from the width of the frame.

### Sponsor banners

Page-only decoration, outside the motion core and not part of the verifier's terrain. `adTexture(cells,
aspect)` paints a canvas from `AD_STYLES` (text only: 한겨울 in two colourways, 한결튜브, the two together, @deepWinterStory,
youtube.com/@deepwinterstory); a board is a row of such cells, optionally weighted in width, and
`adBoard(cells, w, h, centre, right, up)` places a one-sided plane that reads along `right`.

- **Kicker** (`kickerAds`, cloned into `kicker2` for the second jump): one board on the back wall of
  the kicker, read from the landing side, and on each flank of the mound one board under the kicker
  and table and one following the landing slope.
- **Pipe** (`pipeAdsL`, `pipeAdsR`, rebuilt in `rebuildPipe`): a fence of boards on the outer edge of
  each deck. Every board is two planes back to back, so the text reads the right way round from
  inside the pipe and from outside. The boards sit on a fixed grid along the pipe and cycle through
  six layouts (several small 한겨울, the YouTube address, 한결튜브 with 한겨울, and so on). They follow the wall's visibility toggles and are hidden on the near side when
  the near wall is made see-through.

## 8. Verification

```
npm install
node verify/verify.js            # summary, exits non-zero on failure
node verify/verify.js --verbose  # also prints where each worst value occurs
```

Run it after any change to terrain, motion, skeleton or trick parameters. It covers every trick and
size offered in each mode, forward and switch entry, both wall sides, pipe heights 0.6 / 1.0 / 1.6, and
no grab plus a grab lean on either side (122 kicker variants, 236 per pipe height). It then chains every
trick and size into 122 SS combos of 2 and, per pipe height, 32 HP runs of a drop-in plus 8 hits (both
first walls, forward and switch first entry) and runs the same checks over the whole run:

- **ski / head clearance** against the terrain that is actually drawn (on the kicker that includes the
  back face of the kicker and the table),
- **grounded ski-to-snow gap** (catches both clipping and hovering),
- **continuity**: largest speed change between consecutive steps, largest rotation per step, and at
  takeoff and landing the position jump, speed ratio, path turn and body-rotation jump,
- **ride-out alignment**: at the end of the run-out the skis point along the direction of travel,
  nose first or tail first exactly as `landsSwitch()` (and so the UI label) says,
- **combo joins**: position, body rotation and stance jump where the drop-in and the hits meet.

Current results:

| | ski min clearance | frames below −0.05 | grounded gap | max speed change / step |
|---|---|---|---|---|
| kicker | 0.000 | 0 | 0.000 .. 0.045 | 0.58% |
| pipe 0.6 | −0.045 | 0 | 0.031 .. 0.238 | 0.86% |
| pipe 1.0 | +0.039 | 0 | 0.039 .. 0.187 | 0.48% |
| pipe 1.6 | +0.041 | 0 | 0.041 .. 0.150 | 0.37% |
| SS combos of 2 | −0.002 | 0 | 0.000 .. 0.045 | 0.72% |
| HP drop-in + 8 hits, 0.6 | −0.033 | 0 | 0.031 .. 0.246 | 1.34% |
| HP drop-in + 8 hits, 1.0 | +0.039 | 0 | 0.039 .. 0.194 | 1.03% |
| HP drop-in + 8 hits, 1.6 | +0.041 | 0 | 0.041 .. 0.156 | 0.88% |

Position and body-rotation jumps at takeoff and landing are 0 in every case, and ride-out alignment
is 0.9996 or better. The negative clearances are a switch frontflip on the kicker (the long ski tips
trail over the lip; down to −0.002 since the lip stands above the table) and double cork 1260 on the
smallest pipe. On the kicker the skis just touch the snow (0.000) low on the ramp, where it curves most.
At the joins of a combo the position jump is below 2·10⁻⁶ (the sampling offset), the body rotation
jump is 0 and the stance jump is below 10⁻⁹. The largest grounded
gap is the boot in the middle of the transition, where a rigid ski bridges the curve. In the HP runs
the largest speed change per step is the pop of the drop-in ollie on the deck: a real, quick
acceleration of the hip as the legs extend, not a jump. Over the lip the skis are 0.72 clear at most
and never touch it.

## 9. Open items

- Phone layout: checked in an emulated 375×812 window only, not on a real phone. A landscape phone
  gets the desktop layout with the canvas limited to 80% of the window height.
- three.js comes from a CDN (page) and from npm (verifier); the versions differ (r128 vs 0.185). The
  core only uses math classes that behave the same in both.
- The pipe air is a model, not ballistic flight (see §4.2). Making the upper wall reach vertical
  would allow a real ballistic air, but the 24° lean was an explicit request.
- No along-pipe acceleration: `vx` is constant, although the pipe runs downhill.
- Arms are not checked for clipping, and no check that a grab hand actually reaches the ski.
- Only the cork family has an explicit flip count. Rodeo, misty, bio, flatflip and D-spin still lay
  over once per full turn of spin, and "Double Misty" / "Double D-spin" are labels by size only.
- Alley-oop is a trick of its own (upright), not a direction that can be applied to an off-axis trick,
  so there is no alley-oop flat spin or alley-oop double.
- Grab arms are not mirrored on the left wall or for reverse spins; only the body rotation is.
- Drop-in: a run down the deck beside the lip and an ollie in (§4.5). There is no start gate and
  the pop is always a two-footed ollie: a nollie or a one-ski pop is not modelled. `DROP_SPEED`, the
  line's distance from the lip and the pop are picked by eye. The speed is steered, so the first hit
  is as big as the rest. The single-trick view replays the drop-in on every loop.
- Kicker: `KICK_H` and the gap length are picked by eye, not taken from a course specification, and
  the back face of the kicker is a plain steep plane.
- Combos: SS is limited to 2 jumps because only one extra kicker is drawn; the speed on the connector
  is steered, not derived from energy; pipe speed does not change from hit to hit; combos are not
  saved (a reload clears them); an item cannot be edited or reordered, only removed and re-added.
- The competition text was not re-checked line by line against the FIS originals, which are now in
  `docs/fis/` (the cited sections exist there, see §10).

## 10. Competition format and judging explainer

Static text below the 3D view (Korean in the HTML, English in `RULES_EN`), summarising FIS World Cup
Rules 2026/27 §2.7, FIS ICR 2026/27 §3500 and the FIS Park & Pipe Judges Handbook §8–9: run formats
for SS/HP/BA, Overall Impression, SS section-by-section weighting, BA DEAL and HP DAVE analysis axes.
The HP section is intentionally the most detailed. The same three documents are listed in a source note at the
end of the section, in both languages.

The three documents are in `docs/fis/` as downloaded from `assets.fis-ski.com` on 2026-12-02 (see the
README there): World Cup Rules 2026/27 (61 pages), ICR edition November 2026 (297 pages) and the Park
& Pipe Judges Handbook (47 pages). The handbook is **not** a 2026/27 edition: its cover appears
to read 2023/2024 (the extracted text is garbled) and the PDF dates from 2024-09-24; it is the only Park & Pipe judges handbook on the FIS
document page. The cited sections exist: World Cup Rules 2.7 "Format", ICR 3500 "Competition Formats
& Heat Description", Handbook 8 "Judging Criteria" and 9 "Judging System" (9.3 DEAL, 9.4 DAVE).
