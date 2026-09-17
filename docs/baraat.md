# How the baraat works

The opening scene is a baraat: every dancing character in the catalog celebrating
around a band truck on a street. This walks through how it is put together, in the
order you would need to understand it.

If you only want to try it: serve the folder, open the page, press ENTER, then
press **SPACE** and **F**.

## 1. Where the code lives

Everything readable is in `js/`. The obfuscated application bundle,
`build/js14.js`, is touched in four places only.

| File | What it is |
| --- | --- |
| `js/baraat-stage.js` | Shared state: which way the road runs, where the truck is, what the party is doing, and the keyboard shortcuts |
| `js/baraat-environment.js` | Night sky, fog, light, and the contact shadows on the road |
| `js/baraat-road.js` | The street, its railings and its lamp posts |
| `js/baraat-car.js` | The band truck |
| `js/baraat-crowd.js` | All the dancers, their formations, and the marching gait |
| `js/baraat-views.js` | Where the camera stands: the free one and four fixed ones |
| `js/baraat-ui.js` | Everything the viewer touches: mode keys, camera rail, music bar |
| `js/baraat.js` | The conductor: the only thing the bundle talks to |
| `css/baraat.css` | One visual language, for our controls and the app's |

The bundle's four hooks are one line each, in `Render.render` (update),
`Sharing.load_default_scene` (start and camera) and `Sharing.clear_all_models`
(teardown). They all call `window.Baraat`, and the conductor starts and stops
everything else. That is why adding a road and 48 dancers did not mean four more
hooks: it meant none.

The update hook sits **after** the bundle's own `animate_models()` call. That
matters: the crowd writes bone rotations directly, and anything written before
the app's animation mixers run would simply be overwritten by them.

## 2. Reading the catalog

`ajax/models.json` holds 70 entries. An entry is a dancing character when its
`kind` is `animated` and its `category` is not `objects`. That is **52
characters**: 42 in `characters`, 9 in `irl` (they are people too), and `banana2`,
which has no category at all but is a fully rigged, animated character. It leaves
out the 14 static props (couch, pizza, chess set) and the three animated props
(disco ball, cards, cubes), which have no skeleton to dance with.

Two details are easy to get wrong:

- `henryporter1` is listed **twice**, with two overlapping sets of dances. The app
  shuffles `_G.MODELS` on load, so keeping "whichever came first" would give that
  character a different dance on every page load. The two entries are merged
  instead, and the cast is sorted by uid, so the baraat is the same party each
  time.
- Two entries (`henryporter1`'s "Head Bang", `watermelon2`'s "Swing") name a
  `.gltf` that is not on disk, and three characters had a texture file whose name
  contained a literal `%20` while the glTF asked for the decoded name — so the
  texture 404'd and the whole character failed to load. The filenames are fixed,
  and the loader now falls back to a character's next-best dance rather than
  losing them. If every one of a character's dances fails, it says so loudly.

## 3. The seven-slot limit, and why the crowd sits outside it

The app has seven editable model slots: `_G.MAX_MODELS`, the `_G.UMODELS` array,
and about thirty `for (i = 0; i < 0x7; i++)` loops through the bundle. Each slot
is wired to a thumbnail, a row of sliders, the share URL format and the AR and VR
code paths.

Raising that number would mean rewriting those loops in obfuscated code and
generating 52 thumbnails and slider rows — and would very likely break the editor,
sharing and AR. So the crowd is a **scene system** instead, the same way the truck
is: it loads and owns its own models and never touches `_G.UMODELS`. The seven-slot
limit is the limit on *editable* models, and it is simply not the thing standing
between the scene and 52 dancers.

The four characters the opening scene loads into editor slots stay there and stay
fully editable. The crowd loads the other 48 and skips those four, so every
character appears exactly once. `scripts/test-baraat-crowd.cjs` asserts that count
against the real catalog, so it cannot quietly drift.

## 4. Sizing a character (the surprising part)

The obvious way to size a model is a bounding box round it. That does not work
here, and it is worth understanding why.

These are **skinned meshes**. The vertices you see are placed by the skeleton at
draw time; three.js measures the geometry as it was authored, before any of that.
For most of these models `Box3.setFromObject` comes back empty or nonsensical.
That is exactly why the app's own sizing leaves Ackbub roughly six units tall
while everyone else is two.

The skeleton is the honest measure, and every one of the 52 characters is on a
Mixamo rig. `HeadTop_End` is the crown of the skull, so a little is added for hair
and hats; the lowest bone is a toe, just above the sole, so a little is taken off
the bottom. That gives both the height to scale to and the height to stand at.

The bone name prefix is not the same across the catalog — `mixamorig:LeftUpLeg`,
`mixamorig_LeftUpLeg`, and one model with its own prefix entirely — so bones are
always matched by the **end** of their name. That one detail is what makes the
crowd, the sizing and the gait work for all 52 characters instead of most of them.

## 5. The night it happens in

`js/baraat-environment.js` owns the sky, the fog and the light. Two ideas hold it
together: **the band truck is the light**, because a baraat carries its own
lighting and at night that is what you see by; and **the night closes in just
behind the crowd**, so the street never runs away to the horizon.

**The night closes in, and it does so relative to the camera.** A fixed fog
distance cannot do that job here: the free camera sits about twenty units out on
a laptop and forty on a phone, and the POV camera stands *inside* the crowd. So
each frame the fade is worked out from where the camera actually is — it starts
at the distance to the far side of the party, and everything past that is gone
within `fogDepth` units. The party is always clear; the street always dies away
just behind it, at every camera and every zoom.

One cap matters. The fade has to finish before the sky sphere, or the far road will
poke out past the dome with a hard edge instead of a horizon. It is the *start*
of the fade that gets capped, not the end — capping the end would squash the fade
into nothing.

**The sky is drawn, not loaded.** Of the four skybox folders under
`img/skyboxes/`, only `skybox_space3` contains its six cube faces — the rest hold
nothing but a thumbnail and render as a black sky. So the night sky is painted
into a canvas: a gradient, a few hundred stars thinned towards the horizon, and a
moon with a halo. It is mapped onto a sphere **centred on the camera**, because
the party walks hundreds of units down the road and the sky has to come with it.
That puts the sphere's equator at exactly eye level, which means the gradient stop
at 0.5 is the horizon — and it has to be the fog colour, or the road stops against
the sky instead of fading into it.

The canvas is 2048×1024. That is not arbitrary: the texture is magnified
enormously across a sphere that size, and at 1024 across every star was a soft
blob several pixels wide. This is roughly one texel per screen pixel at a normal
field of view, which is what makes them read as points of light rather than
smudges.

**No lights are added.** The app lights its scene like a studio — a hemisphere
light at full strength doing nearly all the work, which is right for inspecting
one model on a grid and wrong for a street at night. Adding a light would make
every material in the scene recompile its shaders, and there are 52 characters in
it, so the three lights the app already made are re-aimed instead: the hemisphere
drops to just enough fill to keep faces off pure black, the directional becomes a
dim cool moon, and the point light becomes the glow off the band's deck — the
brightest thing on the street, by some way. Tone mapping is switched to ACES
**once**, in `start()`, for the same recompiling reason.

All of it is re-asserted every frame and handed back on teardown, because setting
a scene rebuilds the app's background and fog underneath us.

**Shadows are painted, not cast.** Every dancer and the truck carry a soft dark
disc just above the asphalt. Real shadow mapping for 52 skinned meshes would cost
far more than the effect is worth, and at this distance a contact shadow is all
the eye is asking for — without one, characters read as stickers standing on a
photograph.

## 6. The street

`js/baraat-road.js` paints one tile of asphalt into a `<canvas>` — speckle, two
solid edge lines, one dashed centre line — and repeats it along a 260-unit strip,
with a kerb and a verge on each side.

The party keeps walking in one direction for as long as you hold the procession,
so the road has to feel endless. It is not: it is one long strip that re-centres
itself on the truck. Because it only ever jumps by a **whole number of texture
tiles**, the painted markings land in exactly the same place after a jump and the
move is invisible. The app's own `GridHelper` steps aside while the road is up
(two floors at the same height flicker) and is restored on teardown.

### Street furniture, and the app's editing box

The road carries railings and lamp posts down both kerbs. There are a couple of
hundred of them, so each kind is a single `InstancedMesh` — one draw call for
every railing post, one for every lamp pole, one for every head. Both spacings
divide the texture tile length, so they land in the same place when the road
re-centres and the jump stays invisible. The lamp heads glow on their own rather
than being real lights, for the recompiling reason above — and each one also
paints a warm patch of light on the road beneath it, all of them together in one
more draw call. Thirty-odd real street lamps would have meant thirty-odd lights,
and every extra light recompiles every material in the scene.

The road also puts the app's own furniture away. With no road the app draws an
eight-unit editing box: a `GridHelper` floor, a second just under it, and four
more standing on edge to show how far a model can be dragged. The floor sits a
millimetre below the asphalt — inside the depth buffer's precision — so it showed
through in patches, and the walls stood in mid-air across a 260-unit street.

Two things about hiding them. It is re-checked **every frame**, because setting a
scene does not hide the grid, it throws the old one away and builds a new one, and
the opening scene is set immediately after the road is built. And the check only
goes two levels deep rather than traversing the scene, because a full traverse
walks every bone of 52 skeletons: that measured at about two milliseconds a frame
of nothing useful.

## 7. The truck

`scripts/prepare-baraat-car.cjs` produced `models/baraat-car/baraat-car.glb` from
the original conversion: it extracts the truck assembly, recalculates bounds from
actual vertices, stands the tires on the ground, and groups each wheel around its
own axle centre. Body and wheels are merged by material, so 46 draw batches
replace thousands of tiny meshes.

```text
baraat-car
├── body
├── wheel-front-left-steering
│   └── wheel-front-left
└── ... three more wheels
```

The steering groups are added in JavaScript. Rotating a wheel around its local Z
spins it on its axle; rotating its parent around Y steers without disturbing that
axis. The route is straight now, so the steering groups sit at zero — they are
kept because they are what makes a turning route possible later.

Three things are worth knowing about the driving:

- **Direction.** The model's forward is local +X, and the road runs along world X,
  so travelling forwards needs no rotation at all. It holds the middle of the
  road, with the crowd to either side of it.
- **Speed.** It eases in and out rather than snapping. The distance for a frame is
  worked out from the average of the speed at the start and end of that frame,
  with the moment it reaches full pace handled separately. That is what makes a
  ten-second journey come out the same length at 30, 60 or 144 frames per second —
  a plain `speed * delta` would not.
- **Tires.** Rolling a wheel of radius `r` through distance `d` is exactly `d / r`
  radians. The asset is scaled up to 5.4 units so it reads as a band truck next to
  two-unit people, and because the stored radius is measured before scaling, the
  rolling maths divides by the same factor.

## 8. The three things the party can do

`js/baraat-stage.js` holds one small piece of state: the mode.

| Mode | Key | What happens |
| --- | --- | --- |
| `dance` | — | The truck is parked. Everyone dances around it, facing it. |
| `procession` | SPACE | The truck drives off. Everyone stops dancing and marches after it. |
| `spotlight` | F | One soloist dances in a pool of light inside a U of onlookers. |

SPACE toggles the procession, F calls somebody out to dance in the spotlight and
each further press calls somebody else, C cycles the camera (section 13), and ESC
returns to dancing. Keystrokes aimed at the passcode box or any other input are
ignored. On a phone there is no keyboard, so the procession and the spotlight are
buttons in the corner and the cameras are buttons down the side.

The music is the app's own and is not touched by any of this: stopping the truck
stops the truck, not the song.

## 9. Formations

Every standing place is measured **from the truck**, not from the world. That one
choice does most of the work: when the truck drives off, the whole formation
travels with it for free, and each dancer is simply always walking towards a place
that keeps moving away.

- **Baraat.** Rows start level with the cab and fill in behind it, staggered by
  half a step row to row so nobody is hidden directly behind someone else. The
  truck drives down the middle of the road, so the front rows can only use the
  lanes to either side of it — which is what a baraat actually looks like: a few
  people walking alongside the band, the rest packed in behind.
- **Spotlight.** A horseshoe, built from the inside out, centred on the road
  **immediately behind the truck's tail**, so the band is right there playing for
  the soloist. The whole horseshoe is turned a quarter turn anti-clockwise, which
  brings the crowd round to the far side of the soloist from the truck; the
  soloist then faces the crowd, which puts the truck squarely at their back as a
  backdrop. Seats that would land on the truck are dropped rather than the whole
  ring being pushed away — that is what keeps the stage tucked in behind the band.

  The horseshoe reaches about 73° round from the thick of the crowd one way and
  about 86° the other, which leans it slightly towards the right of the SOLO
  camera's frame and leaves the soloist with company on both sides. It is
  deliberately not a full circle: the arms stay open enough that neither the SOLO
  camera nor the free one ends up looking at a wall of backs. The crowd's middle
  therefore sits a little off the soloist's eyeline rather than dead ahead — what
  the test checks is that every onlooker is in front of them, not behind.

  **Who gets the spotlight** is drawn at random rather than taken in catalog
  order, but out of a bag: everybody gets a turn before anybody gets a second one,
  and nobody follows themselves when the bag is refilled. A character who was
  still loading when the round started simply joins the bag, because it is worked
  out from whoever is on the street at the time rather than fixed in advance.

  This is the one place the scene uses real randomness. Everything else — who
  dances what, where they stand, how their timing varies — is drawn from a seed so
  the party is the same on every page load; the point here is that it is different
  every time.

  Outer rows are allowed onto the verge, the way people watching a street
  performance end up on the pavement. Places are handed out by the angle a dancer
  is already standing at, so people mostly stay on their own side instead of all
  crossing the middle, and the camera fits the shape the ring actually took rather
  than assuming a circle.

### Nobody stands in the truck

There is one definition of the space the truck occupies — its length and width,
plus a margin — and both halves of the problem measure against it. The formation
never hands out a place inside that box, and every frame, every dancer (and every
editor model) that has somehow ended up inside it steps out by whichever side is
nearest. For a long vehicle that almost always means stepping sideways out of its
path rather than being shoved along it.

The second half matters because a place being safe is not the same as the walk to
it being safe: coming back from the spotlight, or breaking into a chase, a dancer
takes a straight line that could otherwise clip the truck's corner. The test
checks every frame of both of those transitions.

The pool of light is a flat additive disc, not a real `SpotLight`. Adding a light
to a scene makes every material in it recompile its shaders, and there are 52
characters standing in this one.

## 10. Dances, and why the march is hand-animated

Each dance is its own file: `models/pepe2/hot_stepper.gltf` contains the character
mesh **and** one animation clip. Playing it is ordinary three.js:

```js
const mixer = new THREE.AnimationMixer(model);
mixer.clipAction(clip).play();
// then, every frame:
mixer.update(secondsSinceLastFrame);
```

Clips are ranked by how well they read as street celebration — arms-up joy first,
stepping and bouncing next, floor work after that, and clips that read as
something going wrong (Falling, Ouch, Seizure) last. Within a tier the order is
shuffled per character, so the crowd is not forty-eight copies of "Cheer". Each
dancer also starts at a different point in their loop at a slightly different
rate; without that, a crowd looks like a chorus line.

**The chase is not a dance clip.** None of the 52 characters has a walk or run
cycle — this library is dances, and the two or three run-shaped clips belong to
individual characters. Playing a dance clip while sliding someone across the road
is exactly the thing to avoid, so the march is animated directly instead:

- thighs swing forwards and back, knees fold as the leg comes through and
  straighten as the foot lands;
- arms answer the opposite leg, the way people actually walk;
- the spine leans into the chase and the body rises on each footfall.

Two details make it hold up. First, the stride is driven by **distance covered**,
not by time — one full left-right stride per 1.55 units of ground — so the feet
keep pace with the road instead of skating over it. Second, a bone's rotation is
expressed in its parent's frame, so the axis each joint has to turn around is
worked out once at load time and the running loop is just arithmetic. Marching
cross-fades with the dance clip over about a quarter of a second in both
directions, so nothing snaps.

The four editor models march too. Their skeletons are mid-dance when the crowd
adopts them, so there is no rest pose to read off the bones; three.js can put a
skeleton back into its **bind pose**, which is exactly the reference the gait
needs, and the app re-poses the model later in the same frame so nothing flickers.

### What would need new animation assets

Real baraat dancing is bhangra and its relatives: shoulder work, arms overhead,
the *nagin* dance, dhol-driven jumps. **None of that is in this library**, and
none of it can be faked convincingly by re-timing a hip-hop clip. "Cheer", "Raise
Roof" and "YMCA" are the closest the catalog gets, which is why they are ranked
first. Making the celebration authentically Indian would mean adding new clips —
Mixamo-rigged, one `.gltf` per dance, dropped into `models/<uid>/` and listed in
`ajax/models.json` alongside the existing ones. Nothing in the crowd code would
have to change to use them.

The same is true of walking. The procedural march is a fair approximation of a
jog, but it is an approximation: a real walk cycle, with weight shifting and the
foot planting rather than pivoting, is animation work, not arithmetic.

## 11. The editor models

The opening scene loads four characters into the app's own editor slots. The crowd
gives them places in the same formation — by writing to the model's own `settings`
and calling the app's own `update_pos()` and `update_rot()`, so the sliders keep
telling the truth about where the model is.

The moment you select one of those models to edit, the baraat lets go of it for
the rest of the session and stops moving it. Any model you add yourself from the
library stays exactly where you put it.

One of the four (Ackbub) is the mesh-versus-skeleton case from section 4, and the
crowd nudges its `scale_gui` so it stands the same height as everyone else. Where
a model cannot be measured credibly, the app's own value is left alone.

## 12. Loading and performance

48 models is about 128 MB of glTF, `.bin` and textures. They load four at a time
(two on a phone) and each dancer joins the party as it arrives, so the page stays
responsive and the scene fills in rather than blocking. The control strip shows
how many have arrived and then gets out of the way.

Once everyone is there the scene is roughly 1.5 M triangles across about 240 draw
calls — the extra fifty over the crowd alone are the contact shadows, one per
dancer. On a desktop that renders in about 5 ms, with all the per-frame work —
moving everyone, turning them, running 48 mixers, the gait, the cameras and the
environment — costing close to 2 ms. A phone will work harder; the crowd is not capped there, because
capping it would mean quietly leaving characters out.

## 13. Cameras

The right-hand strip lists five views. **FREE CAM** is the app's own look button:
drag to orbit, scroll to zoom. The other four hold a shot for you, and none of
them is really fixed -- each keeps its framing while the party moves down the
road, it just stops taking orders from the mouse. **C** cycles through them.

| View | Where it stands |
| --- | --- |
| FREE | Orbits, and fits the whole celebration on screen |
| SOLO | In front of the spotlight dancer, above the heads watching them |
| BACK | Behind the back row, high enough to see over everybody |
| FRONT | Down the road ahead of the truck, looking back at the procession |
| POV | At the eye level of somebody standing in the crowd |

Driving a camera is two lines: write `camera.position` and `controls.target`, and
let the app's own `controls.update()` -- which runs after this code every frame --
point the camera at that target. Setting both means the two never fight.

Choosing SOLO also calls for a soloist, because a camera aimed at one is not much
use without one.

**The POV camera** has two problems worth knowing about. The first is that heads
here range from a human skull to a whole watermelon, so there is no distance in
front of the face that clears every one of them; the body whose eyes we borrow is
simply not drawn, the way a first-person camera always does it. The second is
choosing whose eyes: standing in a crowd means people in front of you, and that
is the point of the shot -- what ruins it is somebody close enough to fill the
frame. Candidates are scored on how far back they stand from the truck's body (or
the soloist), squared, so distance is the main driver, with a small penalty for
each person standing within a couple of metres of their eyeline. Anyone pressed
against the vehicle is skipped, or the shot is a wheel arch.

## 14. Fitting the free camera

The free camera fits the party as a **rectangle**, not a bounding sphere: the
celebration is long and shallow, and a sphere would push the camera much further
back than it needs to be and leave everyone tiny. Each screen axis is fitted
separately and the larger of the two distances wins.

The viewing angle comes from `camera_start` in `ajax/vars_and_settings.json`; only
the distance is recomputed, so those numbers are really just an angle. It is set
to look from behind the crowd and a little above — the same direction as the BACK
camera but not as high — so the scene opens on the procession heading away up the
road. On a tall, narrow screen the camera looks down more steeply still, because
a crowd seen at a shallow angle is a crowd hiding behind itself.

While the procession is running, the camera and its orbit target slide by the same
amount the crowd moved -- which keeps the party framed while leaving whatever
angle and zoom you chose untouched. The framing is recomputed on resize and
whenever the mode changes, since a ring is a very different shape from a marching
column.

Two guards, both learned the hard way. A camera whose canvas has not been sized
yet has an aspect of zero or NaN, and fitting to that gives a NaN position that
never recovers -- every later comparison against NaN is false, so the scene would
stay blank forever; the fit waits for a real viewport and retries. And a fixed
shot that cannot be worked out, because whatever it was following has gone, is
never written to the camera: it holds the last good frame instead.

## 15. Why characters used to wink out

Frustum culling tests a mesh's bounding sphere, and for a **skinned** mesh
three.js measures that from the geometry as authored -- before the skeleton moves
any of it. It is the same problem as sizing a character in section 4, and it has
the same cause: 102 of the 136 skinned meshes in this scene have a bounding sphere
with a radius under 0.2, essentially a point. So as the camera moved, characters
vanished while their bodies were still plainly on screen. Sweeping the camera
right round the party used to drop the draw calls from 189 to 153 -- three dozen
dancers gone.

There is no substitute sphere that would be right, because the drawn vertices have
no fixed relationship to the authored ones here. These meshes are simply always
submitted (`frustumCulled = false`), which is what the count staying at 189 all the
way round now demonstrates.

## 16. The interface

Everything the viewer touches shares one language: warm dark glass, a marigold
accent picked to sit with the dusk street behind it, and labels in small
letterspaced caps. `css/baraat.css` is loaded **after** `css.css` on purpose — it
restyles the app's own controls from outside rather than editing them, so nothing
in the original stylesheet had to change.

| Where | What |
| --- | --- |
| Opening card | Title, one line on what this is, the enter button, and the three shortcuts |
| Top left | SPACE and F, showing which is currently running |
| Right rail | The five cameras, each with an icon and a name |
| Above the bottom bar | The music bar |
| Bottom bar | The app's own buttons, wearing drawn icons instead of jpegs |

**Two things are hidden rather than deleted.** The seven-slot model editor down
the left and the app's look / grab / both strip are both still in the page, so
the app's own code can keep talking to them; they are simply never shown. That
also solves a question the rail would otherwise raise: the app, not us, decides
whether a drag turns the camera or moves a model, so the rail clicks the app's
hidden look button once on the way up and dragging turns the camera from then on.

**Changing the music is one click.** The bar shows the track and its genre, with
previous, next and mute either side; the title opens the full list. None of it
reimplements the audio — next and previous move `_G.SONG_INDEX` and call the
app's `play()`, and mute presses the app's own mute button, which knows how to
fade and restore the volume. The song list, which used to be white italics on
black, wears the same glass as everything else, and modal overlays now stack
above the controls instead of underneath them.

The bottom-bar icons are drawn in `js/baraat-ui.js` as small inline SVGs and put
inside the app's existing buttons, so every click handler the app bound is
untouched -- only the dated jpeg inside each button is replaced.

## 17. Checking it

```sh
node --check build/js14.js
for f in js/*.js; do node --check "$f"; done
node scripts/test-baraat-car.cjs
node scripts/test-baraat-crowd.cjs
node scripts/test-baraat-views.cjs
node scripts/test-baraat-environment.cjs
python3 -m http.server 8000
```

The truck test runs the real `.glb` and covers the wheel pivots, ground alignment,
lane, parked idle, acceleration, tire speed, frame-rate independence, deceleration,
bad frame deltas, teardown and late loads.

The crowd test runs against the real `ajax/models.json` with stand-in models, and
covers the cast being exactly the catalog with nobody duplicated or omitted,
spacing, dance choice and timing variety, the catalog shuffle, the broken-asset
fallback, the chase moving actual leg bones, the stride being distance-driven,
the return to dancing, the spotlight sitting just behind the truck, the shuffled
spotlight order giving everybody exactly one turn a round, nobody ever being inside the truck in any mode or while moving between
them, and teardown.

The environment test stubs the app's three lights and its renderer, and checks
that the sky is present and unculled, that fog meets it at the horizon, that tone
mapping is set once, that no lights are added, that the key and the glow travel
with the party, that the background and fog are held against the app putting its
own back, and that teardown hands everything over unchanged.

Then open <http://localhost:8000>, press ENTER, and check the whole cycle by hand:
dancing, SPACE, SPACE again, F, F again, ESC, the five cameras, the music bar
and the track list — plus a browser resize.

One console error is not yours: `ajax/get_from_db_for_library.php` contains a
placeholder response (`{"error":"no tok"}`) and has since the first commit. Its
JSON parsing error is unrelated to any of this.
