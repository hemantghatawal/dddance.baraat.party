/* Checks the baraat crowd against the real catalog: who is in it, where they
   stand, what they dance, and what happens when SPACE and F are pressed.
   Run with: node scripts/test-baraat-crowd.cjs */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const THREE = require('../lib/r119/three.min.js');

const root = path.join(__dirname, '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'ajax/models.json'), 'utf8'));
const settings = JSON.parse(fs.readFileSync(path.join(root, 'ajax/vars_and_settings.json'), 'utf8'));

/* ------------------------------------------------------------ a stand-in model

   A Mixamo skeleton with the bones the gait looks for, so the module can be
   exercised without loading 128MB of real assets. Real bone names carry one of
   three prefixes in this catalog; the test uses the colon form. */
const RIG = [
    ['Hips', null, 1.0], ['Spine', 'Hips', 1.25], ['Neck', 'Spine', 1.55],
    ['Head', 'Neck', 1.65], ['HeadTop_End', 'Head', 1.9],
    ['LeftUpLeg', 'Hips', 0.95], ['LeftLeg', 'LeftUpLeg', 0.5], ['LeftFoot', 'LeftLeg', 0.1],
    ['LeftToeBase', 'LeftFoot', 0.02],
    ['RightUpLeg', 'Hips', 0.95], ['RightLeg', 'RightUpLeg', 0.5], ['RightFoot', 'RightLeg', 0.1],
    ['RightToeBase', 'RightFoot', 0.02],
    ['LeftArm', 'Spine', 1.45], ['LeftForeArm', 'LeftArm', 1.2],
    ['RightArm', 'Spine', 1.45], ['RightForeArm', 'RightArm', 1.2]
];

function fakeGltf(uid) {
    const group = new THREE.Group();
    const made = {};
    for (const [name, parent, y] of RIG) {
        const bone = new THREE.Bone();
        bone.name = 'mixamorig:' + name;
        const holder = parent ? made[parent] : group;
        holder.add(bone);
        bone.position.y = y - (parent ? RIG.find(entry => entry[0] === parent)[2] : 0);
        made[name] = bone;
    }
    const mesh = new THREE.SkinnedMesh(new THREE.BoxBufferGeometry(0.4, 1.9, 0.3), new THREE.MeshBasicMaterial());
    mesh.name = uid + '-mesh';
    group.add(mesh);
    const track = new THREE.QuaternionKeyframeTrack(
        'mixamorig:LeftArm.quaternion', [0, 1], [0, 0, 0, 1, 0, 0.3, 0, 0.95]);
    return { scene: group, animations: [new THREE.AnimationClip('dance', 1, [track])] };
}

/* ------------------------------------------------------------- a stand-in page */

function makeContext(options) {
    const failing = new Set((options && options.failing) || []);
    const pending = [];
    const canvasStub = () => ({
        width: 0, height: 0,
        getContext: () => ({
            fillRect() {}, fillText() {}, createRadialGradient: () => ({ addColorStop() {} }),
            set fillStyle(value) {}, set globalAlpha(value) {}
        })
    });
    const context = {
        console,
        window: {},
        document: { hidden: false, addEventListener() {}, createElement: canvasStub, body: { appendChild() {} } },
        THREE: Object.assign(Object.create(THREE), THREE, {
            GLTFLoader: class {
                load(url, loaded, progress, failed) {
                    pending.push({ url: url, loaded: loaded, failed: failed });
                }
            }
        }),
        _G: {
            MODELS: catalog,
            DEFAULT_SCENE: settings.DEFAULT_SCENE,
            UMODELS: new Array(7).fill(undefined),
            AINDEX: undefined,
            MYDETECT: { is_mobile: false }
        }
    };
    context.window._G = context._G;
    vm.createContext(context);
    for (const file of ['baraat-stage.js', 'baraat-car.js', 'baraat-crowd.js']) {
        vm.runInContext(fs.readFileSync(path.join(root, 'js', file), 'utf8'), context);
    }
    context.settleLoads = function () {
        let guard = 0;
        while (pending.length) {
            if (guard++ > 500) throw new Error('load queue will not settle');
            const job = pending.shift();
            const uid = job.url.split('/')[1];
            if (failing.has(job.url)) job.failed(new Error('missing'));
            else job.loaded(fakeGltf(uid));
        }
    };
    return context;
}

/* --------------------------------------------------------------------- checks */

// Everyone in the catalog who can dance, counted the way a person would.
const expected = new Set();
for (const model of catalog) {
    if (model.kind === 'animated' && model.category !== 'objects' && (model.dances || []).length) {
        expected.add(model.uid);
    }
}
assert.equal(expected.size, 52, 'The catalog holds 52 dancing characters');

const context = makeContext();
const crowd = context.window.BaraatCrowd;
const stage = context.window.BaraatStage;
const scene = new THREE.Scene();
crowd.start(scene);
context.settleLoads();

// --- 1. Every dancing character is on the street, exactly once.
const onStreet = new Set(crowd.dancers.map(dancer => dancer.uid));
const inEditorSlots = new Set();
for (const entry of settings.DEFAULT_SCENE.models) {
    const owner = catalog.find(model => (model.dances || []).some(dance => dance.uid === entry.uid));
    inEditorSlots.add(owner.uid);
}
assert.equal(onStreet.size, crowd.dancers.length, 'Nobody is loaded twice');
assert.equal(crowd.status().failed.length, 0, 'Nobody failed to load');
const everyone = new Set([...onStreet, ...inEditorSlots]);
assert.deepEqual(Array.from(everyone).sort(), Array.from(expected).sort(),
    'Crowd plus editor slots is exactly the catalog: no character is omitted or duplicated');
for (const uid of inEditorSlots) {
    assert.ok(!onStreet.has(uid), uid + ' is not both in the crowd and in an editor slot');
}

// --- 2. Nobody stands on top of anybody, or inside the truck.
const places = crowd.dancers.map(dancer => dancer.slot);
for (let a = 0; a < places.length; a++) {
    for (let b = a + 1; b < places.length; b++) {
        const gap = Math.hypot(places[a].dx - places[b].dx, places[a].dz - places[b].dz);
        assert.ok(gap > 0.9, 'Dancers stand at least 0.9 units apart (found ' + gap.toFixed(2) + ')');
    }
    assert.ok(Math.abs(places[a].dz) <= stage.ROAD.halfWidth,
        'Dancers stay on the road rather than in the fields');
    assert.ok(!insideTruck(places[a].dx + stage.truck.x, places[a].dz),
        'Nobody is asked to stand inside the truck');
}

// The space the truck's body occupies. A character must never be found in it,
// whatever the party is doing and whatever it is in the middle of doing.
function insideTruck(x, z) {
    return Math.abs(x - stage.truck.x) < stage.TRUCK.length / 2 &&
        Math.abs(z - stage.truck.z) < stage.TRUCK.halfWidth;
}

function nobodyInsideTheTruck(when) {
    for (const dancer of crowd.dancers) {
        assert.ok(!insideTruck(dancer.holder.position.x, dancer.holder.position.z),
            dancer.uid + ' is inside the truck ' + when);
    }
}

assert.equal(stage.TRUCK.laneZ, 0, 'The truck drives down the middle of the road');

/* Skinned meshes must not be frustum culled here. three.js measures a skinned
   mesh's bounding sphere from the geometry as authored, before the skeleton
   moves any of it, and for most of these models that comes out as very nearly a
   point -- so characters wink out while their bodies are still on screen. */
for (const dancer of crowd.dancers) {
    let meshes = 0;
    dancer.holder.traverse(part => {
        if (!part.isSkinnedMesh && !part.isMesh) return;
        meshes++;
        assert.equal(part.frustumCulled, false, dancer.uid + ' is never culled while on screen');
    });
    assert.ok(meshes > 0, dancer.uid + ' has something to draw');
}
nobodyInsideTheTruck('when the crowd first forms up');

// --- 3. Different characters, different dances, different timing.
const chosen = crowd.dancers.map(dancer => dancer.danceName);
assert.ok(new Set(chosen).size >= 8, 'The crowd dances more than a couple of different things');
const avoid = ['Falling', 'Laying', 'Ouch', 'Seizure', 'Took Too Much'];
for (const dancer of crowd.dancers) {
    const model = catalog.find(entry => entry.uid === dancer.uid);
    const better = model.dances.some(dance => avoid.indexOf(dance.dance) === -1);
    if (better) assert.ok(avoid.indexOf(dancer.danceName) === -1,
        dancer.uid + ' was not given "' + dancer.danceName + '" when something better exists');
}
const rates = new Set(crowd.dancers.map(dancer => dancer.clipRate.toFixed(4)));
const starts = new Set(crowd.dancers.map(dancer => dancer.action.time.toFixed(4)));
assert.ok(rates.size > crowd.dancers.length * 0.8, 'Playback rates vary across the crowd');
assert.ok(starts.size > crowd.dancers.length * 0.8, 'Clips start at different points in their loops');

// --- 4. The same cast, whichever order the catalog arrives in.
const shuffled = makeContext();
shuffled._G.MODELS = catalog.slice().reverse();
shuffled.window.BaraatCrowd.start(new THREE.Scene());
shuffled.settleLoads();
// Array.from, because these arrays are built inside the sandbox and a deep
// comparison against a plain [] would otherwise trip over the two realms.
const lineup = source => Array.from(source, dancer => dancer.uid + ':' + dancer.danceName).sort();
assert.deepEqual(lineup(shuffled.window.BaraatCrowd.dancers), lineup(crowd.dancers),
    'The app shuffles its catalog; the baraat is the same party regardless');

// --- 5. A broken asset costs a dance, never a character.
const broken = makeContext({ failing: ['models/nug2/' + catalog.find(m => m.uid === 'nug2').dances[0].file.split('/')[2]] });
broken.window.BaraatCrowd.start(new THREE.Scene());
broken.settleLoads();
assert.ok(broken.window.BaraatCrowd.dancers.some(dancer => dancer.uid === 'nug2'),
    'A character whose first dance will not load still joins, with another dance');

// --- 6. SPACE: the crowd follows the truck, on legs that move.
const walker = crowd.dancers[0];
const legBone = walker.rig.leftUpLeg.bone;
const startX = walker.holder.position.x;
const restLeg = legBone.quaternion.clone();
stage.setMode('procession');
context.window.BaraatCar.update(1 / 60); // No model loaded: the truck still advances.
for (let i = 0; i < 240; i++) {
    context.window.BaraatCar.update(1 / 60);
    crowd.update(1 / 60);
}
nobodyInsideTheTruck('during the chase');
assert.ok(stage.truck.x > 2, 'The truck drove down the road');
assert.ok(walker.holder.position.x > startX + 1.5, 'The crowd went after it');
assert.ok(walker.marchWeight > 0.99, 'They are marching, not dancing');
assert.ok(walker.phase > 0, 'The stride advanced');

let legMoved = false;
for (let i = 0; i < 60 && !legMoved; i++) {
    context.window.BaraatCar.update(1 / 60);
    crowd.update(1 / 60);
    if (legBone.quaternion.angleTo(restLeg) > 0.15) legMoved = true;
}
assert.ok(legMoved, 'Legs actually swing: this is a march, not a slide');

// The stride is measured against the ground, so the feet keep pace with it.
const beforeX = walker.holder.position.x, beforePhase = walker.phase;
for (let i = 0; i < 30; i++) { context.window.BaraatCar.update(1 / 60); crowd.update(1 / 60); }
const travelled = walker.holder.position.x - beforeX;
const turns = ((walker.phase - beforePhase) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
const expectedTurns = (travelled / crowd.CONFIG.strideCycle * Math.PI * 2) % (Math.PI * 2);
assert.ok(Math.abs(turns - expectedTurns) < 1e-6, 'Stride is driven by distance covered, not by time');

// --- 7. SPACE again: the truck stops and the dancing comes back.
stage.setMode('dance');
for (let i = 0; i < 900; i++) { context.window.BaraatCar.update(1 / 60); crowd.update(1 / 60); }
nobodyInsideTheTruck('after the truck stops');
assert.equal(stage.truck.speed, 0, 'The truck came to rest');
for (const dancer of crowd.dancers) {
    assert.ok(dancer.marchWeight < 0.001, dancer.uid + ' is dancing again');
    assert.ok(Math.abs(dancer.action.timeScale - dancer.clipRate) < 1e-9, 'At full speed again');
    assert.ok(Math.abs(dancer.holder.position.x - (stage.truck.x + dancer.slot.dx)) < 0.05,
        dancer.uid + ' is back in formation around the truck');
}

// --- 8. F: one soloist, everyone else in a ring that clears the truck.
stage.setMode('spotlight');
for (let i = 0; i < 900; i++) { context.window.BaraatCar.update(1 / 60); crowd.update(1 / 60); }
nobodyInsideTheTruck('during the spotlight');
const soloist = crowd.soloist;
assert.ok(soloist, 'Somebody has the spotlight');
const onlookers = crowd.dancers.filter(dancer => dancer !== soloist);
assert.ok(onlookers.every(dancer => dancer.stageSlot), 'Everyone else has a place in the U');
const centre = { x: soloist.holder.position.x, z: soloist.holder.position.z };
for (const dancer of onlookers) {
    const away = Math.hypot(dancer.holder.position.x - centre.x, dancer.holder.position.z - centre.z);
    assert.ok(away > crowd.CONFIG.stageRadius - 0.6, dancer.uid + ' stands clear of the stage');
    assert.ok(Math.abs(dancer.action.timeScale) < Math.abs(dancer.clipRate),
        'Onlookers keep time gently rather than dancing full out');
}
assert.ok(Math.abs(soloist.action.timeScale - soloist.clipRate) < 1e-9, 'The soloist dances full out');
// The soloist turns their back on the truck and dances to the crowd, and the
// crowd gathers on the far side of them from it, so it is the backdrop.
function facingOf(dancer) {
    return { x: Math.sin(dancer.holder.rotation.y), z: Math.cos(dancer.holder.rotation.y) };
}
const toTruck = { x: stage.truck.x - centre.x, z: stage.truck.z - centre.z };
const truckLength = Math.hypot(toTruck.x, toTruck.z);
const look = facingOf(soloist);
assert.ok((look.x * toTruck.x + look.z * toTruck.z) / truckLength < -0.95,
    'The soloist has their back to the truck');

const crowdMiddle = onlookers.reduce((sum, dancer) => ({
    x: sum.x + (dancer.holder.position.x - centre.x) / onlookers.length,
    z: sum.z + (dancer.holder.position.z - centre.z) / onlookers.length
}), { x: 0, z: 0 });
const crowdLength = Math.hypot(crowdMiddle.x, crowdMiddle.z);
assert.ok((crowdMiddle.x * toTruck.x + crowdMiddle.z * toTruck.z) / (crowdLength * truckLength) < -0.7,
    'The crowd watches from the far side of the soloist from the truck');
/* The horseshoe reaches further across the road than back towards the viewer, so
   its middle sits a little off the soloist's eyeline rather than dead ahead. What
   matters is that every onlooker is in front of them, not behind. */
assert.ok((look.x * crowdMiddle.x + look.z * crowdMiddle.z) / crowdLength > 0.8,
    'The soloist dances towards the crowd');
for (const dancer of onlookers) {
    const seat = { x: dancer.holder.position.x - centre.x, z: dancer.holder.position.z - centre.z };
    const away = Math.hypot(seat.x, seat.z);
    assert.ok((look.x * seat.x + look.z * seat.z) / away > -0.1,
        dancer.uid + ' is watching from in front of the soloist, not behind them');
}
for (const dancer of onlookers) {
    const eyes = facingOf(dancer);
    const toStage = { x: centre.x - dancer.holder.position.x, z: centre.z - dancer.holder.position.z };
    const reach = Math.hypot(toStage.x, toStage.z);
    assert.ok((eyes.x * toStage.x + eyes.z * toStage.z) / reach > 0.9,
        dancer.uid + ' is watching the soloist');
}

const behindTail = stage.truck.x - stage.TRUCK.length / 2 - centre.x;
assert.ok(behindTail > 0, 'The soloist is behind the truck, not in front of it');
assert.ok(behindTail < crowd.CONFIG.stageGap + stage.TRUCK.clearance + 0.4,
    'The soloist stands just behind the tail, with the band right there');
assert.ok(!insideTruck(centre.x, centre.z), 'The stage is not set underneath the truck');

// --- Pressing F again hands the spotlight on, and does it in a shuffled order.
const first = crowd.soloist;
stage.toggleSpotlight();
assert.notEqual(crowd.soloist, first, 'F again sends somebody else out to dance');

/* Everybody gets a turn before anybody gets a second one, and nobody follows
   themselves. The order within a round is random, so what is checked is the
   property, not a sequence. */
/* A scene that has never had a spotlight starts with an empty bag, so its first
   run of draws is exactly one round -- which is the only way to observe a round
   boundary from outside. */
function spotlightRun(where, draws) {
    const itsStage = where.window.BaraatStage;
    const itsCrowd = where.window.BaraatCrowd;
    itsStage.setMode('spotlight');
    const order = [itsCrowd.soloist.uid];
    for (let i = 1; i < draws; i++) {
        const previous = itsCrowd.soloist;
        itsStage.toggleSpotlight();
        assert.notEqual(itsCrowd.soloist, previous, 'Nobody follows themselves');
        order.push(itsCrowd.soloist.uid);
    }
    return order;
}

const fresh = makeContext();
fresh.window.BaraatCrowd.start(new THREE.Scene());
fresh.settleLoads();
const size = fresh.window.BaraatCrowd.dancers.length;
const firstRound = spotlightRun(fresh, size);
assert.equal(new Set(firstRound).size, size, 'A round gives everybody exactly one turn');

// Two scenes should not hand out the same order: this is drawn, not fixed.
const other = makeContext();
other.window.BaraatCrowd.start(new THREE.Scene());
other.settleLoads();
assert.notEqual(spotlightRun(other, 12).join(','), firstRound.slice(0, 12).join(','),
    'The spotlight order is drawn fresh each time, not a fixed running order');

// --- 9. Walking between formations never routes anyone through the truck.
stage.setMode('dance');
for (let i = 0; i < 900; i++) {
    context.window.BaraatCar.update(1 / 60);
    crowd.update(1 / 60);
    nobodyInsideTheTruck('while walking back from the spotlight');
}
stage.setMode('procession');
for (let i = 0; i < 600; i++) {
    context.window.BaraatCar.update(1 / 60);
    crowd.update(1 / 60);
    nobodyInsideTheTruck('while breaking into the chase');
}
stage.setMode('dance');

// --- 10. Teardown leaves nothing behind.
crowd.clear();
assert.equal(scene.children.length, 0, 'Changing scene removes the whole crowd');
assert.equal(crowd.status().loaded, 0);

console.log('PASS: all 52 characters present once, spacing, truck clearance, dance choice and timing\n' +
            '      variety, catalog order, broken-asset fallback, chase with real leg movement,\n' +
            '      distance-driven stride, return to dancing, spotlight just behind the truck\n' +
            '      with the soloist backed onto it and the crowd watching from the far side,\n' +
            '      a shuffled spotlight order giving everybody one turn a round,\n' +
            '      nobody inside the truck in any mode or between them, no culling of dancers,\n' +
            '      cleanup.');
