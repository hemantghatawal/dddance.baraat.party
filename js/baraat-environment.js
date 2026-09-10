/* The evening the baraat happens in: sky, fog, light, and the ground shadows
 * that make everybody look like they are standing on the road.
 *
 * The app lights its scene like a studio -- a hemisphere light at full strength
 * doing nearly all the work -- which is right for looking at one model on a grid
 * and wrong for a street at dusk. Rather than add lights, which would make every
 * material in the scene recompile its shaders (and there are 52 characters in
 * it), this re-aims the three the app already made.
 *
 * Everything here is re-asserted each frame and put back on teardown, because
 * setting a scene rebuilds the app's own background and fog underneath us.
 */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        skyRadius: 64,        // Comfortably inside the camera's far plane of 100.
        /* A dusk gradient, top of the canvas to the bottom. The sphere is centred
           on the camera, so its equator is exactly eye level -- which means the
           stop at 0.5 is the horizon, and it has to be the fog colour for the
           road to fade into the sky rather than stop against it. */
        skyStops: [
            [0.00, '#101736'],  // Zenith.
            [0.22, '#2c2a5e'],
            [0.38, '#6b4a72'],
            [0.46, '#a4694f'],
            [0.50, '#b0724f'],  // The horizon: matches `horizon` below.
            [0.56, '#7a5340'],
            [1.00, '#241d22']   // Haze below eye level.
        ],
        horizon: 0xb0724f,    // Fog colour: what the road fades into.
        fogNear: 34,          // Far enough out that the party itself stays clear.
        fogFar: 62,           // Fully fogged just before the sky dome, so they meet.

        hemisphere: 0.4,
        hemisphereSky: 0xffd9b4,
        hemisphereGround: 0x3b3038,
        key: 1.05,            // The low sun, raking across the street.
        keyColor: 0xffd2a1,
        keyPosition: [-34, 15, 24],
        truckGlow: 1.5,       // The point light, kept over the band's deck.
        truckGlowColor: 0xffd08a,
        truckGlowRange: 26,
        truckGlowHeight: 3.4,

        exposure: 1.15,
        shadowOpacity: 0.55,
        shadowY: 0.014        // Above the asphalt, below everybody's feet.
    });

    let sky = null;
    let fog = null;
    let shadowTexture = null;
    let scene = null;
    let restore = null;       // What the app had before we changed anything.

    /* ------------------------------------------------------------------- sky */

    function paintSky() {
        const canvas = document.createElement('canvas');
        canvas.width = 4;
        canvas.height = 512;
        const ctx = canvas.getContext('2d');
        const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
        for (const [at, colour] of CONFIG.skyStops) gradient.addColorStop(at, colour);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const texture = new THREE.CanvasTexture(canvas);
        texture.encoding = THREE.sRGBEncoding;
        return texture;
    }

    /* A sphere around the camera rather than around the world: the party walks
       hundreds of units down the road, and the sky has to come with it. */
    function makeSky() {
        const mesh = new THREE.Mesh(
            new THREE.SphereBufferGeometry(CONFIG.skyRadius, 32, 20),
            new THREE.MeshBasicMaterial({
                map: paintSky(), side: THREE.BackSide, depthWrite: false, fog: false
            })
        );
        mesh.name = 'baraat-sky';
        mesh.renderOrder = -1; // Drawn before anything that has to sit in front of it.
        mesh.frustumCulled = false;
        return mesh;
    }

    /* -------------------------------------------------------------- shadows */

    /* A soft dark disc that goes under a character. Real shadow mapping for 52
       skinned meshes would cost far more than this is worth, and at this scale a
       contact shadow is all the eye is asking for. */
    function shadowMap() {
        if (shadowTexture) return shadowTexture;
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        const glow = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        glow.addColorStop(0, 'rgba(0,0,0,0.92)');
        glow.addColorStop(0.35, 'rgba(0,0,0,0.6)');
        glow.addColorStop(0.72, 'rgba(0,0,0,0.16)');
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, size, size);
        shadowTexture = new THREE.CanvasTexture(canvas);
        return shadowTexture;
    }

    function groundShadow(radius) {
        const mesh = new THREE.Mesh(
            new THREE.PlaneBufferGeometry(radius * 2, radius * 2),
            new THREE.MeshBasicMaterial({
                map: shadowMap(), transparent: true, opacity: CONFIG.shadowOpacity,
                depthWrite: false, fog: true
            })
        );
        mesh.name = 'baraat-shadow';
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = CONFIG.shadowY;
        mesh.renderOrder = 1;
        mesh.frustumCulled = false;
        return mesh;
    }

    /* ----------------------------------------------------------------- light */

    function three() { return window._G && _G.MYTHREE; }

    /* Re-aim the app's own three lights. Called every frame, because a scene
       change writes its own values over these. */
    function light() {
        const app = three();
        if (!app) return;
        const truck = window.BaraatStage.truck;

        if (app.hlight) {
            app.hlight.intensity = CONFIG.hemisphere;
            app.hlight.color.setHex(CONFIG.hemisphereSky);
            if (app.hlight.groundColor) app.hlight.groundColor.setHex(CONFIG.hemisphereGround);
        }
        if (app.dlight) {
            app.dlight.intensity = CONFIG.key;
            app.dlight.color.setHex(CONFIG.keyColor);
            // Travels with the party, so the light rakes the street the same way
            // however far down the road everybody has walked.
            app.dlight.position.set(truck.x + CONFIG.keyPosition[0],
                CONFIG.keyPosition[1], CONFIG.keyPosition[2]);
            if (app.dlight.target) app.dlight.target.position.set(truck.x, 0, truck.z);
        }
        if (app.plight) {
            // The point light becomes the glow off the band's deck.
            app.plight.intensity = CONFIG.truckGlow;
            app.plight.color.setHex(CONFIG.truckGlowColor);
            app.plight.distance = CONFIG.truckGlowRange;
            app.plight.position.set(truck.x, CONFIG.truckGlowHeight, truck.z);
        }
    }

    /* ------------------------------------------------------------ life cycle */

    function start(target) {
        clear();
        scene = target;
        const app = three();
        const renderer = app && app.renderer;

        restore = {
            background: scene.background,
            fog: scene.fog,
            toneMapping: renderer ? renderer.toneMapping : null,
            exposure: renderer ? renderer.toneMappingExposure : null,
            lights: app ? {
                hemisphere: app.hlight && app.hlight.intensity,
                key: app.dlight && app.dlight.intensity,
                point: app.plight && app.plight.intensity
            } : null
        };

        sky = makeSky();
        scene.add(sky);
        fog = new THREE.Fog(CONFIG.horizon, CONFIG.fogNear, CONFIG.fogFar);

        /* Set once, not per frame: changing tone mapping makes every material in
           the scene recompile, so this happens before the crowd arrives. */
        if (renderer) {
            renderer.toneMapping = THREE.ACESFilmicToneMapping;
            renderer.toneMappingExposure = CONFIG.exposure;
        }
        update(0);
    }

    function update() {
        if (!scene) return;
        const app = three();
        // The app rebuilds its background and fog whenever a scene is set, so
        // both are re-asserted rather than assumed.
        if (scene.background) scene.background = null;
        /* Not just `scene.fog !== fog`: the app reaches into whatever fog the
           scene has and writes its own near and far onto it, so those are set
           again here rather than assumed. */
        if (scene.fog !== fog) scene.fog = fog;
        if (fog.near !== CONFIG.fogNear || fog.far !== CONFIG.fogFar) {
            fog.near = CONFIG.fogNear;
            fog.far = CONFIG.fogFar;
            fog.color.setHex(CONFIG.horizon);
        }
        if (sky && app && app.camera) sky.position.copy(app.camera.position);
        light();
    }

    function clear() {
        if (sky) {
            sky.parent && sky.parent.remove(sky);
            sky.material.map && sky.material.map.dispose();
            sky.material.dispose();
            sky.geometry.dispose();
        }
        if (scene && restore) {
            scene.background = restore.background;
            scene.fog = restore.fog;
            const app = three();
            const renderer = app && app.renderer;
            if (renderer && restore.toneMapping !== null) {
                renderer.toneMapping = restore.toneMapping;
                renderer.toneMappingExposure = restore.exposure;
            }
            if (app && restore.lights) {
                if (app.hlight && restore.lights.hemisphere != null) app.hlight.intensity = restore.lights.hemisphere;
                if (app.dlight && restore.lights.key != null) app.dlight.intensity = restore.lights.key;
                if (app.plight && restore.lights.point != null) app.plight.intensity = restore.lights.point;
            }
        }
        if (shadowTexture) shadowTexture.dispose();
        shadowTexture = null;
        sky = null;
        fog = null;
        scene = null;
        restore = null;
    }

    window.BaraatEnvironment = Object.freeze({ start, update, clear, groundShadow, CONFIG });
}());
