# The 3D town

A number in brackets is a decision in `docs/decisions.md`.

## How it is put together

- **The 3D town is a lazy chunk loaded only on the town home**; no three.js in the main chunk. It draws
  `townScene(state)`: add to that (with a test) instead of reaching into state from a component. What a scene
  does not hold comes from another pure, tested function of state, never from a component reading state itself:
  `gradingRoom` and `labRoom` (the lab's rooms), `deliveryRoute` and `deliveryRoutesKey`.
- Geometry is made by code and merged (`build-*.ts`, `kit.ts`); the camera's maths is `rig.ts`, picking is
  `pick.ts`, a scooter's ride is `rides.ts`, the picture's cost and when Automatic steps a level down are
  `quality.ts` (a frame's cost is read from the card's own timer, `gpu-timer.ts`, never by timing the screen or
  reading a pixel: 465), where a name plate stands is `plates.ts`, the lab's plan is `lab.ts`, where a round's
  notes hang is `notes.ts` (where a floor's board stands: `boardSpot`), the idle life (smoke, aviation lights)
  is `life.ts`, and a season's colours are `seasons.ts` (which season it is: `client/src/season.ts`, with no
  three.js, since the View menu in the main chunk reads it). All are tested without a browser: keep new maths
  there, out of the components.
- **The 3D scene lives beside the app, not in the town page** (`client/src/keeptown.tsx`, 536): the page hands it
  props through `KeptTown`, and it is parked while the dashboard is up. Anything in the scene that runs by itself
  must stop on `resting`. A size reaches the canvas only through `Steady`. After telling the card to free
  something in a hidden window, `flush()`. Its last picture stands there at once on the way back (`laststill.tsx`),
  and it is given up only when memory was all but gone at two looks a minute apart (603).
- **The canvas is as wide as the window, and the menu stands over its left** (604): `menuWidth` moves the middle of
  the picture (`camera.tsx`, a view offset), and the camera's maths takes what the menu leaves for its window. Never
  narrow the canvas for it: that makes every buffer anew.
- **Each thing's drawing is kept** (`placeKept` in `kit.ts`, 470): a change to one thing draws that thing only.
  A key must hold everything the drawing is made from (`lastGround`'s too), or a stale drawing comes back; a
  tower's lists what `drawTower` reads, and a test reads `build-towers.ts` for a read that has not joined it.
- A helper mesh that shares the merged geometry's `position` attribute must `deleteAttribute("position")` before
  `dispose()`, or it frees the town's own buffer.
- Never tie the canvas's pixel ratio to something that happens often: changing it reallocates every buffer of
  the composer, 0.1 to 0.3 s each time (471).
- The composer's depth texture is filled just before its first swap: an effect in the first pass after the
  render reads the frame before. The halo is in a later pass while crease shading is on.
- A triangle count in a test is a guard, not a budget: when a look change passes it, measure a frame before and
  after and write both numbers beside the new figure.
- **The whole town is the start view and the furthest one** (609): `homeRig` in `rig.ts` leaves the same share of the
  window free round the town's edge at every size (`MARGIN`), `wholeRig` shows it from any side, and a turn goes round
  `turnsAbout`. Never move the camera past `fitDistance`, and never turn it about the point it looks at.
- **The watch mode's shots are in `director.ts`** (612). After changing one, film a minute of it and look at the pictures:
  no test finds a roof before the camera.

## What is in it, and what isn't

- No grade of an idea is shown in the town (169): grades are read in the dashboard.
- **There is no first-person view** (474): the town is looked at from above. The walk, Look in and Ride along
  were built and taken out; do not bring them back unasked. What cannot be seen from above is not modelled (a
  lobby's inside is behind its glass).
- **Landmarks are scenery** (430), built to read as what they are (460, 462). The Grader lab, the test site, the
  pizzeria and the noticeboard are things to open; nothing but a tower, a site or a stopped pizzeria keeps a
  name up without the pointer. **Nothing is drawn outside the town's square** (463): no river, no hill; the paper
  beyond is pegged out by `surveyBlocks`.
- **A person is found through `personAt`** (`model.ts`, 455): the plate's foot, the halo (their own shape,
  `figure`) and the drawn figure all stand there.
- **The halos are the town's own effect** (`halo.ts`, 443): one mask, the composer's depth, a ring of samples.
  Not the library's `Outline`.

## Shapes

- **A flat roof is a field laid on its walls** (`roofField` in `build-ground.ts`, 467): no thin plate set in from
  a soft-edged box, whose shadow breaks into dots on the shoulder. Detail on a plain building is scored in
  `C.cardShade`, where its lit panes come on at night.
- A `flat` lifts itself 0.01 and a `drift` 0.014: never add a lift of your own to either. Two flat things at one
  height flicker through each other as the camera moves, and a still picture can look fine.
- **Nothing lies just in front of a night pane** (657, `nightlight.test.ts`): that layer is pulled nearer, the more the
  flatter it is seen, so it comes through a face up to 0.065 before it. Leave the stretch out, or put the pane in front.
  A round's notes on their whiteboard are the one exception.
- **A rod casts no shadow** (`Bag.fine` in `kit.ts`, 469): draw a scaffold's bars, a crane, a thin rail or a cable
  inside `L.solid.fine(() => ...)`. It is still one mesh and still in a picked thing's halo; the shadow pass
  alone leaves it out (`castDepth`).
- A shadow's edge is about three device pixels of saw-tooth at the closest zoom. A caster a twentieth of a cell
  high beside a surface a twentieth wide puts that edge where it shows as a dotted line: change the shapes, not
  the light. The light's `radius` at 0 leaves the teeth and adds specks at the foot of walls.
- Solid plates set one inside another with the tallest outside hide everything within. A bowl needs rings
  (`Bag.ring`).
- **A desk is one geometry** (`build-desk.ts`, 456): its top, ends, chair, screen stand, keyboard and lamp stem,
  drawn once for every desk. The screen and the lamp's shade are lit, so each is its own instanced mesh.
- A small mesh that moves (a bird) reads as a few pixels at the home view and as a shard close to the camera.
  Look at anything new from both ends of the zoom before keeping it.

## Light, night and seasons

- **A roof is drawn with snow on it** (507): `L.solid.drift(..., snowOn(colour))` on a flat one,
  `snowyRoof(colour)` as a sloping one's crown.
- **What snow lies on is drawn in `crownOf` its colour** (440): a tree's crown, a lawn's patch (`Bag.drift`), a
  roof's. A season repaints by colour (`recolour`); a new plant in the leaves' greens turns with it, and a green
  that must not (the sign's basil) is another green.
- Light a room by adding to the material: people, desks and pizza boxes take the room's light after dark in their
  own material (`roomLit`, `ROOM_LIGHT` in `look.ts`, 458); floors and the lobby's glass take it flat in the
  night layer. Brightening a thing's colour lights only what the sun or the moon already reaches. No pool of
  light anywhere but under a street lamp.
- A light in a room joins the night layer: after adding anything to a floor or a landmark, look at it at night
  and in winter. Look at every season after touching a roof or a lawn.
