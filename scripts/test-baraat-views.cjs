/* Checks the camera views: where each one stands, what it does to the app's
   orbit controls, and the rules that keep the POV shot watchable.
   Run with: node scripts/test-baraat-views.cjs */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const THREE = require('../lib/r119/three.min.js');

/* A stand-in crowd, so the views can be tested without loading any models. The
   views module only ever asks a dancer for its position, facing and root. */
function dancerAt(uid, x, z, facing) {
    return {
        uid: uid,
        holder: { position: new THREE.Vector3(x, 0, z), rotation: { y: facing || 0 }, visible: true },
        root: { position: { y: 0 } }
    };
}

function makeScene(options) {
    const settings = options || {};
    const context = {
        console, THREE,
        window: {},
        document: { hidden: false, addEventListener() {} }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/baraat-stage.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/baraat-views.js'), 'utf8'), context);

    const stage = context.window.BaraatStage;
    // A row of onlookers behind the truck, and one of them out in front of it.
    const dancers = [];
    for (let i = 0; i < 12; i++) dancers.push(dancerAt('back' + i, -3 - i * 1.4, (i % 4) * 1.3 - 2, 0));
    dancers.push(dancerAt('againstTheTruck', -0.4, 0.2, 0));
    dancers.push(dancerAt('aheadOfIt', 9, 0.5, 0));
    const soloist = dancerAt('soloist', -8, 0, Math.PI); // Faces -Z, towards the crowd.

    context.window.BaraatCrowd = {
        CONFIG: { targetHeight: 1.95 },
        dancers: dancers.concat([soloist]),
        get soloist() { return stage.mode === stage.MODES.spotlight ? soloist : null; },
        bounds() { return { centerX: -6, centerZ: 0, halfX: 6, halfZ: 5 }; }
    };

    const camera = new THREE.PerspectiveCamera(45, settings.aspect || 1.78, 0.1, 100);
    camera.position.set(0, 4.2, 10.5);
    const controls = { target: new THREE.Vector3(0, 0.8, 0), enabled: true };
    return { context: context, stage: stage, views: context.window.BaraatViews,
             crowd: context.window.BaraatCrowd, camera: camera, controls: controls, soloist: soloist };
}

function run(scene, seconds) {
    for (let i = 0; i < seconds * 60; i++) scene.views.update(1 / 60);
}

/* ------------------------------------------------------------------ checks */

const scene = makeScene();
const { views, stage, camera, controls, crowd } = scene;
views.attach(camera, controls);

// --- The free camera is the one you start with, and it is the only one you can drive.
assert.equal(views.current, 'free', 'The scene opens on the free camera');
assert.equal(controls.enabled, true, 'The free camera takes orders from the mouse');
// Array.from, because VIEWS is built inside the sandbox and a deep comparison
// against a plain array would otherwise trip over the two realms.
assert.deepEqual(Array.from(views.VIEWS, view => view.id), ['free', 'stage', 'crowd', 'front', 'pov'],
    'Five views, free first');
assert.ok(Array.from(views.VIEWS).every(view => view.label && view.title), 'Every view is labelled and explained');
run(scene, 1);
assert.ok(camera.position.distanceTo(controls.target) > 5, 'The free camera fits the party on screen');

// --- Behind the crowd, high enough to look over it.
views.select('crowd');
run(scene, 2);
assert.equal(controls.enabled, false, 'A fixed camera stops taking orders from the mouse');
assert.ok(camera.position.x < crowd.bounds().centerX - crowd.bounds().halfX,
    'The camera stands behind the back row');
assert.ok(camera.position.y > 5, 'High enough to see over everybody');
assert.ok(controls.target.x > camera.position.x, 'And looks forward, up the road');

// --- Ahead of the truck, looking back.
views.select('front');
run(scene, 2);
assert.ok(camera.position.x > stage.truck.x + stage.TRUCK.length / 2,
    'The camera stands ahead of the truck');
assert.ok(controls.target.x < camera.position.x, 'Looking back at the procession');

// --- The soloist's camera asks for a soloist, and stands where they can see them.
assert.notEqual(stage.mode, stage.MODES.spotlight);
views.select('stage');
assert.equal(stage.mode, stage.MODES.spotlight, 'Choosing the soloist camera calls for a soloist');
run(scene, 2);
const star = crowd.soloist;
const toStar = new THREE.Vector3(star.holder.position.x - camera.position.x, 0,
                                 star.holder.position.z - camera.position.z);
const looking = new THREE.Vector3(Math.sin(star.holder.rotation.y), 0, Math.cos(star.holder.rotation.y));
assert.ok(toStar.clone().normalize().dot(looking) < -0.9,
    'The camera stands in front of the soloist, where their face is');
assert.ok(camera.position.y > 2.5, 'Above the heads of the people watching');
assert.ok(Math.hypot(controls.target.x - star.holder.position.x,
                     controls.target.z - star.holder.position.z) < 0.01, 'Aimed at the soloist');

// --- POV: somebody's eyes, with their own body out of the way.
stage.setMode('dance');
views.select('pov');
run(scene, 1);
const borrowed = crowd.dancers.filter(dancer => !dancer.holder.visible);
assert.equal(borrowed.length, 1, 'Exactly one body is hidden while we use its eyes');
assert.ok(Math.abs(camera.position.y - 1.95 * 0.9) < 0.2, 'The camera sits at eye level');
assert.ok(Math.hypot(camera.position.x - borrowed[0].holder.position.x,
                     camera.position.z - borrowed[0].holder.position.z) < 0.3,
    'And stands where that character stands');
assert.notEqual(borrowed[0].uid, 'againstTheTruck', 'Not somebody pressed against the vehicle');
assert.notEqual(borrowed[0].uid, 'aheadOfIt', 'Not somebody watching the party from outside it');

// --- Switching away puts the body back.
views.select('free');
assert.equal(crowd.dancers.filter(dancer => !dancer.holder.visible).length, 0,
    'Leaving the POV gives the character back to the crowd');
assert.equal(controls.enabled, true, 'And hands the camera back to the viewer');

// --- Cycling walks the list and comes back round.
const seen = [];
for (let i = 0; i < views.VIEWS.length; i++) { views.cycle(); seen.push(views.current); }
assert.deepEqual(seen, ['stage', 'crowd', 'front', 'pov', 'free'], 'C walks through every view');
assert.equal(crowd.dancers.filter(dancer => !dancer.holder.visible).length, 0,
    'Cycling past the POV leaves nobody invisible');

// --- A shot that cannot be worked out must never reach the camera.
views.select('crowd');
run(scene, 1);
const held = camera.position.clone();
const realBounds = crowd.bounds;
crowd.bounds = () => ({ centerX: NaN, centerZ: 0, halfX: NaN, halfZ: 5 });
run(scene, 1);
assert.ok(camera.position.equals(held), 'A NaN shot holds the last good frame instead of blanking');
// Once the shot makes sense again the camera picks it up and follows.
crowd.bounds = () => ({ centerX: 6, centerZ: 0, halfX: 6, halfZ: 5 });
run(scene, 2);
assert.ok(Number.isFinite(camera.position.x) && camera.position.x > held.x + 5,
    'And the camera picks up again, and follows the party, once the shot makes sense');
crowd.bounds = realBounds;

// --- Teardown.
views.reset();
assert.equal(views.current, 'free', 'A new scene opens on the free camera again');

console.log('PASS: five views, free camera drivable and fixed ones not, behind-the-crowd and\n' +
            '      ahead-of-the-truck placement, soloist framing and the mode it calls for,\n' +
            '      POV eye level with the borrowed body hidden and restored, cycling, NaN guard.');
