/* Checks the dusk environment: what it sets, what it holds against the app
   changing it back, and what it puts back on the way out.
   Run with: node scripts/test-baraat-environment.cjs */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const THREE = require('../lib/r119/three.min.js');

function canvasStub() {
    return {
        width: 0, height: 0,
        getContext: () => ({
            createLinearGradient: () => ({ addColorStop() {} }),
            createRadialGradient: () => ({ addColorStop() {} }),
            fillRect() {}, beginPath() {}, arc() {}, fill() {},
            set fillStyle(value) {}, set globalAlpha(value) {}
        })
    };
}

function makeScene() {
    const context = {
        console, THREE,
        window: {},
        document: { hidden: false, addEventListener() {}, createElement: canvasStub }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/baraat-stage.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/baraat-environment.js'), 'utf8'), context);

    // Stand-ins for the three lights and the renderer the app makes.
    const app = {
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(45, 1.78, 0.1, 100),
        hlight: new THREE.HemisphereLight(0xeeeeee, 0x999999, 1),
        dlight: new THREE.DirectionalLight(0xffffff, 0.75),
        plight: new THREE.PointLight(0xfffce9, 0.75, 30),
        renderer: { toneMapping: THREE.LinearToneMapping, toneMappingExposure: 1 }
    };
    app.scene.background = new THREE.Color(0x112233);
    app.scene.fog = new THREE.Fog(0x111111, 0.0025, 9999);
    // The modules reach the app through _G.MYTHREE, so that is what is stubbed.
    const globals = { MYTHREE: app };
    context._G = globals;
    context.window._G = globals;
    return { context, app, env: context.window.BaraatEnvironment, stage: context.window.BaraatStage };
}

const { context, app, env, stage } = makeScene();
const before = {
    background: app.scene.background,
    fog: app.scene.fog,
    hemisphere: app.hlight.intensity,
    key: app.dlight.intensity,
    point: app.plight.intensity,
    toneMapping: app.renderer.toneMapping
};

env.start(app.scene);

// --- The sky is there, and it is the only thing standing in for a background.
const sky = app.scene.getObjectByName('baraat-sky');
assert.ok(sky, 'The dusk sky is in the scene');
assert.equal(sky.material.side, THREE.BackSide, 'Seen from the inside');
assert.equal(sky.material.fog, false, 'The sky is not itself fogged');
assert.equal(sky.frustumCulled, false, 'And is never culled out from under us');
assert.equal(app.scene.background, null, 'The app background steps aside for it');

// --- Fog closes in behind the party rather than sitting at a fixed distance.
assert.ok(app.scene.fog !== before.fog, 'The scene gets our fog, not the app default');
assert.equal('#' + app.scene.fog.color.getHexString(), '#' + new THREE.Color(env.CONFIG.horizon).getHexString(),
    'The fog is the colour of the night it fades into');
assert.ok(Math.abs(app.scene.fog.far - app.scene.fog.near - env.CONFIG.fogDepth) < 1e-9,
    'The fade is a fixed length');

/* The whole point: whichever camera you are on and however far out you have
   zoomed, the party is clear and the street dies away just behind it. */
function fogAfterCameraAt(x, y, z) {
    app.camera.position.set(x, y, z);
    env.update(1 / 60);
    return { near: app.scene.fog.near, far: app.scene.fog.far };
}
const close = fogAfterCameraAt(0, 8, 14);
const wide = fogAfterCameraAt(0, 16, 34);
assert.ok(wide.near > close.near, 'Pulling the camera back pushes the fade back with it');
assert.ok(close.near >= 14, 'The party is never fogged: the fade starts past its far side');
assert.ok(wide.far <= env.CONFIG.skyRadius,
    'Everything is gone before the sky sphere, so the street never meets a hard edge');
// From a long way out -- a phone holds the free camera forty units back -- the
// fade still has to finish inside the sky rather than past it.
const distant = fogAfterCameraAt(0, 30, 80);
assert.ok(distant.far <= env.CONFIG.skyRadius, 'The fade always finishes before the dome');
assert.ok(Math.abs(distant.far - distant.near - env.CONFIG.fogDepth) < 1e-9,
    'And capping the start keeps the fade its full length, rather than squashing it');

const inside = fogAfterCameraAt(0, 1.7, 0);
assert.equal(inside.near, env.CONFIG.fogMinimum,
    'Even standing inside the crowd you can see the people around you');

// --- Tone mapping is set once, not per frame: it recompiles every material.
assert.equal(app.renderer.toneMapping, THREE.ACESFilmicToneMapping);
assert.equal(app.renderer.toneMappingExposure, env.CONFIG.exposure);

// --- The lights are re-aimed rather than added to.
let lights = 0;
app.scene.traverse(part => { if (part.isLight) lights++; });
assert.equal(lights, 0, 'No lights are added: that would recompile every material in the scene');
assert.equal(app.hlight.intensity, env.CONFIG.hemisphere, 'The studio hemisphere comes down');
assert.equal(app.dlight.intensity, env.CONFIG.key, 'And a moon takes over from the sun');
assert.ok(app.plight.intensity > app.dlight.intensity + app.hlight.intensity,
    'The band truck is the brightest thing on the street, which is what makes it night');

// --- The key light and the truck glow travel with the party.
stage.truck.x = 40;
env.update(1 / 60);
assert.equal(app.plight.position.x, 40, 'The glow stays over the band');
assert.equal(app.dlight.position.x, 40 + env.CONFIG.keyPosition[0],
    'And the sun rakes the street the same way however far they have walked');
app.camera.position.set(40, 8, 12);
env.update(1 / 60);
assert.ok(sky.position.equals(app.camera.position), 'The sky is carried along with the camera');

// --- Setting a scene rewrites the app's fog and background; both are held.
app.scene.background = new THREE.Color(0x445566);
app.scene.fog.far = 9999;
app.scene.fog.near = 0.0025;
env.update(1 / 60);
assert.equal(app.scene.background, null, 'A background put back by the app is taken down again');
assert.ok(app.scene.fog.near >= env.CONFIG.fogMinimum, 'And the fog is restated, not just re-assigned');
assert.ok(Math.abs(app.scene.fog.far - app.scene.fog.near - env.CONFIG.fogDepth) < 1e-9);

// --- A contact shadow lies flat, just above the road, and is never culled.
const shadow = env.groundShadow(0.6);
assert.equal(shadow.geometry.parameters.width, 1.2, 'Sized by radius');
assert.ok(Math.abs(shadow.rotation.x + Math.PI / 2) < 1e-9, 'Lying on the ground');
assert.ok(shadow.position.y > stage.ROAD.surfaceY, 'Above the asphalt, not fighting it');
assert.equal(shadow.material.depthWrite, false, 'And does not write depth over the dancers');
assert.equal(shadow.frustumCulled, false);

// --- Teardown gives the app its own scene back.
env.clear();
assert.equal(app.scene.getObjectByName('baraat-sky'), undefined, 'The sky is taken down');
assert.equal(app.scene.background, before.background, 'The background is given back');
assert.equal(app.scene.fog, before.fog, 'So is the fog');
assert.equal(app.renderer.toneMapping, before.toneMapping, 'And the tone mapping');
assert.equal(app.hlight.intensity, before.hemisphere, 'And every light intensity');
assert.equal(app.dlight.intensity, before.key);
assert.equal(app.plight.intensity, before.point);

console.log('PASS: night sky present and unculled, fog closing in behind the party at every camera\n' +
            '      distance and never past the sky, tone mapping set once, lights re-aimed rather\n' +
            '      than added with the truck the brightest thing out there, key and glow travelling\n' +
            '      with the party, sky riding the camera, background and fog held against the app,\n' +
            '      contact shadow shape, and a clean handover back on teardown.');
