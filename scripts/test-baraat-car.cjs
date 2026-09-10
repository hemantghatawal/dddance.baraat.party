/* Checks the prepared truck asset and the straight-line procession drive.
   Run with: node scripts/test-baraat-car.cjs */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
global.THREE = require('../lib/r119/three.min.js');
global.window = global;
eval(fs.readFileSync(path.join(__dirname, '../lib/r119/GLTFLoader.js'), 'utf8'));
const bytes = fs.readFileSync(path.join(__dirname, '../models/baraat-car/baraat-car.glb'));
const parse = () => new Promise((resolve, reject) => new THREE.GLTFLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '', resolve, reject));

const WHEELS = ['wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right'];

(async () => {
    const gltf = await parse();

    // --- The asset itself still carries the pivots the animation code relies on.
    for (const name of WHEELS) {
        const wheel = gltf.scene.getObjectByName(name);
        assert.ok(wheel && wheel.userData.wheelRadius > 0, name + ' has a prepared radius');
        const bounds = new THREE.Box3().setFromObject(wheel);
        const center = bounds.getCenter(new THREE.Vector3());
        assert.ok(Math.abs(center.x - wheel.position.x) < 0.005, 'Pivot centred horizontally');
        assert.ok(Math.abs(center.y - wheel.position.y) < 0.005, 'Pivot centred vertically');
    }
    const box = new THREE.Box3().setFromObject(gltf.scene);
    assert.ok(Math.abs(box.min.y) < 0.001, 'Tires sit on the ground');
    assert.ok(Math.abs(box.getSize(new THREE.Vector3()).x - 2.8) < 0.001, 'Normalized truck length');

    // --- Run the real module against a stub loader and a stub document.
    const pending = [];
    const context = {
        window: {}, document: { hidden: false, addEventListener() {} }, console,
        THREE: Object.assign({}, THREE, {
            GLTFLoader: class {
                load(url, loaded) {
                    assert.equal(url, 'models/baraat-car/baraat-car.glb');
                    pending.push(loaded);
                }
            }
        })
    };
    vm.createContext(context);
    for (const file of ['baraat-stage.js', 'baraat-car.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/', file), 'utf8'), context);
    }
    const stage = context.window.BaraatStage;
    const api = context.window.BaraatCar;
    const scene = new THREE.Scene();

    function start() {
        api.start(scene);
        pending.shift()({ scene: gltf.scene.clone(true) });
        return scene.getObjectByName('baraat-car');
    }
    const roll = car => car.getObjectByName(WHEELS[0]).rotation.z;

    let car = start();
    assert.equal(car.rotation.y, 0, 'Straight route needs no turn: local +X is the road direction');
    assert.equal(car.position.z, stage.TRUCK.laneZ, 'Truck holds its lane');
    const measured = new THREE.Box3().setFromObject(car);
    assert.ok(Math.abs((measured.max.x - measured.min.x) - stage.TRUCK.length) < 0.01,
        'Truck is scaled to the length the rest of the scene expects');
    assert.ok(Math.abs(measured.min.y) < 0.01, 'Scaling keeps the tires on the road');

    // --- Parked while the crowd dances.
    for (let i = 0; i < 120; i++) api.update(1 / 60);
    assert.equal(car.position.x, api.CONFIG.startX, 'Truck stays put until the procession starts');
    assert.equal(Math.abs(roll(car)), 0, 'Parked tires do not turn');

    // --- SPACE starts the procession; the truck accelerates instead of jumping.
    stage.setMode('procession');
    api.update(1 / 60);
    const firstStep = car.position.x - api.CONFIG.startX;
    assert.ok(firstStep > 0 && firstStep < api.CONFIG.cruiseSpeed / 60, 'Eases up to speed');
    for (let i = 0; i < 600; i++) api.update(1 / 60);
    assert.ok(car.position.x > 5, 'Truck travels down the road');
    assert.ok(Math.abs(api.speed - api.CONFIG.cruiseSpeed) < 1e-6, 'Reaches cruising speed');
    assert.ok(roll(car) < 0, 'Tires roll forward');
    assert.ok(Math.abs(stage.truck.x - car.position.x) < 1e-9, 'Truck position is published to the stage');

    // --- Tire rotation matches distance travelled: d / r radians.
    // The radius is stored on the unscaled model, so scale it the same way.
    const radius = car.getObjectByName(WHEELS[0]).userData.wheelRadius * api.modelScale;
    const beforeX = car.position.x, beforeRoll = roll(car);
    for (let i = 0; i < 60; i++) api.update(1 / 60);
    const travelled = car.position.x - beforeX;
    const TWO_PI = Math.PI * 2;
    // Tire rotation is kept inside one turn, so compare the angles the same way.
    const turned = ((beforeRoll - roll(car)) % TWO_PI + TWO_PI) % TWO_PI;
    const expected = (travelled / radius) % TWO_PI;
    assert.ok(Math.abs(turned - expected) < 1e-6, 'Tires roll at the correct speed: d / r radians');

    // --- The same ten seconds at a different frame rate ends in the same place,
    //     including the stretch where the truck is still getting up to speed.
    function driveFor(seconds, fps) {
        api.clear(); stage.reset();
        const truck = start();
        stage.setMode('procession');
        for (let i = 0; i < seconds * fps; i++) api.update(1 / fps);
        return { x: truck.position.x, roll: roll(truck), car: truck };
    }
    const at60 = driveFor(10, 60);
    const at30 = driveFor(10, 30);
    const at144 = driveFor(10, 144);
    assert.ok(Math.abs(at30.x - at60.x) < 1e-6, 'Motion is independent of frame rate');
    assert.ok(Math.abs(at144.x - at60.x) < 1e-6, 'Motion is independent of frame rate');
    assert.ok(Math.abs(at30.roll - at60.roll) < 1e-6, 'Tire rotation is independent of frame rate');
    car = at144.car;

    // --- Releasing SPACE brings it to a stop rather than freezing it mid-frame.
    stage.setMode('dance');
    const stopping = car.position.x;
    api.update(1 / 60);
    assert.ok(car.position.x > stopping, 'Truck coasts down instead of stopping dead');
    for (let i = 0; i < 600; i++) api.update(1 / 60);
    const stopped = car.position.x;
    assert.equal(api.speed, 0, 'Truck comes to rest');
    for (let i = 0; i < 60; i++) api.update(1 / 60);
    assert.equal(car.position.x, stopped, 'And stays at rest while the crowd dances');

    // --- Bad frame deltas are ignored.
    api.update(NaN); api.update(-1); api.update(0);
    assert.equal(car.position.x, stopped, 'Invalid frame deltas move nothing');

    // --- Scene teardown.
    api.clear();
    assert.equal(scene.children.length, 0, 'Scene change removes the truck');
    api.start(scene); api.clear();
    pending.shift()({ scene: gltf.scene.clone(true) });
    assert.equal(scene.children.length, 0, 'A late load cannot restore the truck into a cleared scene');

    console.log('PASS: asset pivots, ground alignment, lane, parked idle, acceleration, straight drive,\n' +
                '      tire speed, frame-rate independence, deceleration, invalid deltas, cleanup, stale loads.');
})().catch(error => { console.error(error); process.exitCode = 1; });
