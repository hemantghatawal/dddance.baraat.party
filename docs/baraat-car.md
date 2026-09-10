# How the baraat car works

The first scene now includes your band truck driving around the dancers. The truck is a scene prop; it does not occupy a dancer slot or appear in the existing model editor/share data.

## 1. Prepare the asset

The original `models/model.glb` contained the truck in `group_18`, unrelated geometry elsewhere, and incorrect bounding boxes from conversion. The prepared file is `models/baraat-car/baraat-car.glb`.

`scripts/prepare-baraat-car.cjs` extracts that assembly, recalculates bounds from actual vertices, scales it to 2.8 scene units long, and places its tires on the ground. It groups the four wheel assemblies around their axle centers. Body and wheel geometry are then combined by material: 46 drawing batches replace thousands of little meshes. The original colors are preserved; the supplied conversion contained no image textures.

To repeat preparation with the original conversion:

```sh
node scripts/prepare-baraat-car.cjs /path/to/original-model.glb
```

This script is specific to this asset's assembly and tire nodes. It is not an automatic wheel detector for arbitrary cars.

## 2. Understand the hierarchy

```text
baraat-car
├── body
├── wheel-front-left-steering
│   └── wheel-front-left
├── wheel-front-right-steering
│   └── wheel-front-right
├── wheel-rear-left-steering
│   └── wheel-rear-left
└── wheel-rear-right-steering
    └── wheel-rear-right
```

The GLB stores the body and four wheel pivots. JavaScript adds the steering groups. Moving the root moves the entire truck. Rotating a wheel around local Z spins it around its axle. Rotating its parent around Y changes steering without changing the roll axis.

## 3. Move using elapsed time

The readable animation code lives in `js/baraat-car.js`. Its `CONFIG` controls `speed`, `routeRadius`, and `startAngle`.

Every render frame, distance travelled is `speed * delta`, where delta is seconds since the previous frame. The rear axle follows a circle outside the dancers, and the truck faces the tangent to that circle. Each wheel rolls by its own travelled distance divided by its radius. Inner wheels travel less than outer wheels, and the front wheels steer into the turn.

The truck pauses with the existing global pause, during capture, and while the document is hidden. Long frame gaps are capped to avoid jumps when returning to the page.

## 4. Connect it to the website

`index.html` loads the readable car script before the existing bundle. Only four small hooks are added to `build/js14.js`:

- Start the truck when `Sharing.load_default_scene` runs.
- Update it in `Render.render`, using the existing frame delta.
- Fit the opening camera to the route, including portrait screens and viewport resizing.
- Remove it in `Sharing.clear_all_models`, including ignoring late load callbacks.

The opening camera in `ajax/vars_and_settings.json` is pulled back to frame the truck and dancers. A loading failure leaves the original dancers usable.

## 5. Verify

Run from the project folder:

```sh
node --check js/baraat-car.js
node --check build/js14.js
node scripts/test-baraat-car.cjs
python3 -m http.server 8000
```

Open http://localhost:8000 and press ENTER. Check a full lap, tire rotation, camera framing, and the existing dancer controls. The automated checks cover the real asset's pivots and ground alignment, frame-rate independence, hidden-tab behavior, and scene cleanup.

The existing library endpoint `ajax/get_from_db_for_library.php` contains a placeholder error response. Its JSON parsing error predates this change and is separate from the default scene and car animation.
