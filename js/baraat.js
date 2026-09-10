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
        margin: 1.18,     // Leave a little air around the party when fitting the camera.
        minDistance: 9,
        maxDistance: 34
    });

    let framing = null;   // { camera, controls } once the opening camera exists.
    let followX = null;   // Party centre from the previous frame, for camera follow.

    function parts() {
        return [window.BaraatRoad, window.BaraatCar, window.BaraatCrowd].filter(Boolean);
    }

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
        const bounds = partyBounds();
        // A sphere that contains the party, seen through the narrower of the two
        // field-of-view angles, tells us how far back the camera has to sit.
        const radius = Math.hypot(bounds.halfX, bounds.halfZ) * CONFIG.margin;
        const vertical = THREE.Math.degToRad(camera.fov) / 2;
        const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
        const distance = Math.min(
            CONFIG.maxDistance,
            Math.max(CONFIG.minDistance, radius / Math.tan(Math.min(vertical, horizontal)))
        );

        const target = new THREE.Vector3(bounds.centerX, framing.targetY, bounds.centerZ);
        const direction = framing.direction.clone().multiplyScalar(distance);
        camera.position.copy(target).add(direction);
        controls.target.copy(target);
        camera.lookAt(target);
        framing.aspect = camera.aspect;
        followX = bounds.centerX;
    }

    /* Slide the camera and its orbit target by the same amount the party moved.
       Doing both keeps whatever angle and zoom the viewer chose. */
    function followParty() {
        if (!framing || followX === null) return;
        const { camera, controls } = framing;
        if (Math.abs(camera.aspect - framing.aspect) > 0.001) { fitCamera(); return; }
        const centerX = partyBounds().centerX;
        const shift = centerX - followX;
        if (Math.abs(shift) < 0.0001) return;
        camera.position.x += shift;
        controls.target.x += shift;
        followX = centerX;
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
            aspect: camera.aspect
        };
        fitCamera();
    }

    function start(scene) {
        window.BaraatStage.reset();
        framing = null;
        followX = null;
        for (const part of parts()) part.start(scene);
        window.BaraatStage.ready = true;
    }

    function update(delta) {
        if (document.hidden) return;
        for (const part of parts()) part.update(delta);
        followParty();
    }

    function clear() {
        window.BaraatStage.ready = false;
        for (const part of parts()) part.clear();
        window.BaraatStage.reset();
        framing = null;
        followX = null;
    }

    window.Baraat = Object.freeze({ start, update, clear, frameCamera, fitCamera });
}());
