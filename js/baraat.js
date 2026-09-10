/* The conductor for the opening baraat scene.
 *
 * The bundle only knows about this one object. It calls start() when the default
 * scene loads, update() once per rendered frame, frameCamera() when the opening
 * camera is placed, and clear() when the scene is torn down. Everything else --
 * the road, the truck, the crowd -- is started and stopped from here, so the
 * obfuscated bundle never needs to learn about any of them.
 */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        margin: 1.12,     // Leave a little air around the party when fitting the camera.
        headroom: 1.6,    // Vertical room for the dancers and the truck's roof.
        portraitElevation: 0.72, // Radians (about 41 degrees) on a tall, narrow screen.
        minDistance: 9,
        maxDistance: 40
    });

    let framing = null;   // { camera, controls } once the opening camera exists.
    let followX = null;   // Party centre from the previous frame, for camera follow.

    function parts() {
        return [window.BaraatRoad, window.BaraatCar, window.BaraatCrowd].filter(Boolean);
    }

    function ui() { return window.BaraatUI; }

    /* How much room the whole celebration takes up, and where its middle is.
       The crowd knows its own shape; without it we still frame the truck. */
    function partyBounds() {
        const truck = window.BaraatStage.truck;
        const crowd = window.BaraatCrowd;
        const shape = crowd && crowd.bounds();
        if (!shape) return { centerX: truck.x, centerZ: truck.z, halfX: 3.2, halfZ: 2.2 };
        return shape;
    }

    function fitCamera() {
        if (!framing) return;
        const { camera, controls } = framing;
        /* A camera whose canvas has not been sized yet has an aspect of zero or
           NaN. Fitting to that produces a nonsense distance -- and a NaN position
           never recovers, because every later comparison against it is false, so
           the scene stays blank forever. Wait for a real viewport instead. */
        if (!(camera.aspect > 0) || !Number.isFinite(camera.aspect)) return;
        const bounds = partyBounds();
        /* The party is a long, shallow rectangle, not a ball, so fitting a sphere
           around it would push the camera much further back than it needs to be
           and leave the crowd tiny. Instead each screen axis is fitted separately
           and the camera takes whichever of the two distances is larger.

           Across the screen we need the length of the street the party occupies.
           Up the screen we need the depth of the crowd as the tilted camera sees
           it, plus enough room for the dancers themselves and the truck. */
        const vertical = THREE.Math.degToRad(camera.fov) / 2;
        const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
        const direction = viewDirection(camera.aspect);
        const tilt = Math.asin(Math.min(1, Math.max(-1, direction.y)));
        const halfUp = bounds.halfZ * Math.sin(Math.PI / 2 - tilt) + CONFIG.headroom;
        const distance = Math.min(CONFIG.maxDistance, Math.max(CONFIG.minDistance, CONFIG.margin * Math.max(
            bounds.halfX / Math.tan(horizontal),
            halfUp / Math.tan(vertical)
        )));

        const target = new THREE.Vector3(bounds.centerX, framing.targetY, bounds.centerZ);
        camera.position.copy(target).addScaledVector(direction, distance);
        controls.target.copy(target);
        camera.lookAt(target);
        framing.aspect = camera.aspect;
        framing.fitted = true;
        followX = bounds.centerX;
    }

    /* Slide the camera and its orbit target by the same amount the party moved.
       Doing both keeps whatever angle and zoom the viewer chose. */
    function followParty() {
        if (!framing) return;
        const { camera, controls } = framing;
        // Retry until the fit has actually happened -- the first attempt is
        // skipped when the canvas has no size yet -- and again on every resize.
        if (!framing.fitted || Math.abs(camera.aspect - framing.aspect) > 0.001) { fitCamera(); return; }
        const centerX = partyBounds().centerX;
        const shift = centerX - followX;
        if (Math.abs(shift) < 0.0001) return;
        camera.position.x += shift;
        controls.target.x += shift;
        followX = centerX;
    }

    /* On a phone held upright the crowd is seen almost edge on, and everyone
       hides behind the person in front. Tall, narrow screens therefore look down
       into the party more steeply; wide screens keep the angle chosen in
       ajax/vars_and_settings.json. */
    function viewDirection(aspect) {
        const base = framing.direction;
        const flat = Math.hypot(base.x, base.z) || 1;
        const baseElevation = Math.asin(Math.min(1, Math.max(-1, base.y)));
        const portrait = Math.min(1, Math.max(0, (1 - aspect) / 0.45));
        const elevation = baseElevation + portrait * Math.max(0, CONFIG.portraitElevation - baseElevation);
        const level = Math.cos(elevation);
        return new THREE.Vector3(base.x / flat * level, Math.sin(elevation), base.z / flat * level);
    }

    function frameCamera(camera, controls) {
        const start = camera.position.clone().sub(controls.target);
        framing = {
            camera: camera,
            controls: controls,
            targetY: controls.target.y,
            // Keep the viewing angle chosen in vars_and_settings.json; only the
            // distance is recomputed to suit the screen and the size of the crowd.
            direction: start.lengthSq() > 0 ? start.normalize() : new THREE.Vector3(0, 0.36, 1).normalize(),
            aspect: camera.aspect,
            fitted: false
        };
        fitCamera();
    }

    function start(scene) {
        window.BaraatStage.reset();
        framing = null;
        followX = null;
        for (const part of parts()) part.start(scene);
        window.BaraatStage.ready = true;
        ui() && ui().show(true);
    }

    function update(delta) {
        // No check for a hidden tab here: every module already clamps how much
        // time one frame may represent, so returning to the page catches up
        // smoothly rather than teleporting, and a hidden pane still animates.
        for (const part of parts()) part.update(delta);
        followParty();
        ui() && ui().paint();
    }

    function clear() {
        window.BaraatStage.ready = false;
        ui() && ui().show(false);
        for (const part of parts()) part.clear();
        window.BaraatStage.reset();
        framing = null;
        followX = null;
    }

    // The spotlight ring is a very different shape from the marching column, so
    // the camera re-fits whenever the party changes what it is doing.
    window.BaraatStage.onChange(() => fitCamera());

    window.Baraat = Object.freeze({ start, update, clear, frameCamera, fitCamera });
}());
