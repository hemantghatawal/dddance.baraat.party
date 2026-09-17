/* The night the baraat happens in: sky, fog, light, and the ground shadows that
 * make everybody look like they are standing on the road.
 *
 * Two ideas hold this together. The band truck is the light -- a baraat carries
 * its own lighting, and at night that is what you see by. And the night closes in
 * just behind the crowd, so the street does not run away to the horizon: the fog
 * is worked out from where the camera is each frame rather than being fixed, so
 * the party stays clear and everything past it goes dark, whichever camera you
 * are on and however far out you have zoomed.
 *
 * The app lights its scene like a studio -- a hemisphere light at full strength
 * doing nearly all the work -- which is right for looking at one model on a grid
 * and wrong for a street at night. Rather than add lights, which would make every
 * material in the scene recompile its shaders (and there are 52 characters in
 * it), this re-aims the three the app already made.
 *
 * Everything here is re-asserted each frame and put back on teardown, because
 * setting a scene rebuilds the app's own background and fog underneath us.
 */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        skyRadius: 88,        // Comfortably inside the camera's far plane of 100.
        /* A night gradient, top of the canvas to the bottom. The sphere is centred
           on the camera, so its equator is exactly eye level -- which means the
           stop at 0.5 is the horizon, and it has to be the fog colour for the
           road to fade into the sky rather than stop against it. */
        skyStops: [
            [0.00, '#03040a'],  // Zenith.
            [0.30, '#060812'],
            [0.44, '#0a0e1e'],
            [0.50, '#0b0e18'],  // The horizon: matches `horizon` below.
            [0.58, '#07090f'],
            [1.00, '#030409']   // Below eye level.
        ],
        horizon: 0x0b0e18,    // Fog colour: what the street disappears into.
        /* The sky is one texture wrapped around a 64-unit sphere, so it is
           magnified enormously: at 1024 across, a star was a soft blob several
           pixels wide. This is about one texel per screen pixel at a normal field
           of view, which is what makes them read as points of light. */
        skyCanvas: [2048, 1024],
        stars: 900,
        moon: { at: [0.7, 0.2], radius: 0.026 },  // Across and down the sky, then as a share of its height.

        /* How the night closes in. Both are measured from the party rather than
           set outright: the fade begins where the crowd ends, so the whole party
           is clear and the street dies away just behind it. */
        fogClear: 1,          // Multiples of the party's radius kept clear.
        fogDepth: 18,         // How long the fade from clear to gone takes.
        fogMinimum: 9,        // Even from inside the crowd, you can see this far.

        hemisphere: 0.26,     // Just enough to keep faces off pure black.
        hemisphereSky: 0x41537f,
        hemisphereGround: 0x0b0b12,
        key: 0.5,             // The moon, not the sun.
        keyColor: 0xaebfe8,
        keyPosition: [-30, 26, 20],
        truckGlow: 2.9,       // The band truck is the light everyone dances by.
        truckGlowColor: 0xffbe72,
        truckGlowRange: 26,
        truckGlowHeight: 3.4,

        exposure: 1.3,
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
        canvas.width = CONFIG.skyCanvas[0];
        canvas.height = CONFIG.skyCanvas[1];
        const ctx = canvas.getContext('2d');
        const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
        for (const [at, colour] of CONFIG.skyStops) gradient.addColorStop(at, colour);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        /* Stars thin out towards the horizon, the way haze thins them in life.
           They are drawn from a fixed sequence so the sky is the same every load. */
        let seed = 20260917;
        const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
        for (let i = 0; i < CONFIG.stars; i++) {
            const x = random() * canvas.width;
            const height = Math.pow(random(), 1.6);          // Crowded near the top.
            const y = height * canvas.height * 0.47;
            const size = 0.5 + random() * 0.9;
            ctx.globalAlpha = (0.25 + random() * 0.7) * (1 - height * 0.55);
            ctx.fillStyle = random() > 0.85 ? '#cfe0ff' : '#ffffff';
            ctx.beginPath();
            ctx.arc(x, y, size, 0, Math.PI * 2);
            ctx.fill();
        }

        const moonX = CONFIG.moon.at[0] * canvas.width;
        const moonY = CONFIG.moon.at[1] * canvas.height;
        const moonR = CONFIG.moon.radius * canvas.height;
        const halo = ctx.createRadialGradient(moonX, moonY, 0, moonX, moonY, moonR * 7);
        halo.addColorStop(0, 'rgba(198,214,255,0.30)');
        halo.addColorStop(1, 'rgba(198,214,255,0)');
        ctx.globalAlpha = 1;
        ctx.fillStyle = halo;
        ctx.fillRect(moonX - moonR * 7, moonY - moonR * 7, moonR * 14, moonR * 14);
        ctx.fillStyle = '#eef2ff';
        ctx.beginPath();
        ctx.arc(moonX, moonY, moonR, 0, Math.PI * 2);
        ctx.fill();

        const texture = new THREE.CanvasTexture(canvas);
        texture.encoding = THREE.sRGBEncoding;
        // Mipmaps would only soften a texture that is never minified.
        texture.generateMipmaps = false;
        texture.minFilter = THREE.LinearFilter;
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

    /* How much room the party takes up. The crowd knows its own shape; before it
       has loaded, the truck stands in for it. */
    function party() {
        const crowd = window.BaraatCrowd;
        const shape = crowd && crowd.bounds();
        if (shape) return shape;
        const truck = window.BaraatStage.truck;
        return { centerX: truck.x, centerZ: truck.z, halfX: 3.2, halfZ: 2.2 };
    }

    /* Close the night in just behind the crowd.
     *
     * A fixed fog distance cannot do this: the free camera sits twenty units out
     * on a laptop and thirty on a phone, and the POV camera stands inside the
     * crowd. So the fade starts where the party ends -- the distance from the
     * camera to the far side of it -- and everything past that goes dark over the
     * next few strides. The party is always clear; the street never runs away to
     * the horizon. */
    function haze() {
        const app = three();
        if (!fog || !app || !app.camera) return;
        const shape = party();
        const away = Math.hypot(app.camera.position.x - shape.centerX,
            app.camera.position.y - 1, app.camera.position.z - shape.centerZ);
        const radius = Math.hypot(shape.halfX, shape.halfZ);
        /* The fade must finish before the sky sphere, or the far road pokes out
           past the dome with a hard edge instead of a horizon. On a phone the
           free camera sits forty units out, which is far enough for that to
           matter, so the start of the fade is capped rather than the end of it --
           capping the end would squash the fade into nothing. */
        const latest = CONFIG.skyRadius - CONFIG.fogDepth;
        fog.near = Math.min(latest, Math.max(CONFIG.fogMinimum, away + radius * CONFIG.fogClear));
        fog.far = fog.near + CONFIG.fogDepth;
        fog.color.setHex(CONFIG.horizon);
    }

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
        fog = new THREE.Fog(CONFIG.horizon, CONFIG.fogMinimum, CONFIG.fogMinimum + CONFIG.fogDepth);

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
           scene has and writes its own near and far onto it. Restating them every
           frame settles that, and the distances are worked out fresh anyway. */
        if (scene.fog !== fog) scene.fog = fog;
        haze();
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
