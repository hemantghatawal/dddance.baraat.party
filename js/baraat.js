/* The conductor for the opening baraat scene.
 *
 * The bundle only knows about this one object. It calls start() when the default
 * scene loads, update() once per rendered frame, frameCamera() when the opening
 * camera is placed, and clear() when the scene is torn down. Everything else --
 * the road, the truck, the crowd, the cameras -- is started and stopped from
 * here, so the obfuscated bundle never needs to learn about any of them.
 */
(function () {
    'use strict';

    /* The environment goes first: it changes tone mapping, which makes every
       material in the scene recompile, so it is done before any model arrives. */
    function parts() {
        return [window.BaraatEnvironment, window.BaraatRoad, window.BaraatCar, window.BaraatCrowd]
            .filter(Boolean);
    }

    function ui() { return window.BaraatUI; }
    function views() { return window.BaraatViews; }

    function start(scene) {
        window.BaraatStage.reset();
        views() && views().reset();
        for (const part of parts()) part.start(scene);
        window.BaraatStage.ready = true;
        ui() && ui().show(true);
    }

    function update(delta) {
        // No check for a hidden tab here: every module already clamps how much
        // time one frame may represent, so returning to the page catches up
        // smoothly rather than teleporting, and a hidden pane still animates.
        for (const part of parts()) part.update(delta);
        views() && views().update(delta);
        ui() && ui().paint();
    }

    function clear() {
        window.BaraatStage.ready = false;
        ui() && ui().show(false);
        for (const part of parts()) part.clear();
        window.BaraatStage.reset();
        views() && views().reset();
    }

    /* The bundle hands the opening camera over once the default scene has loaded.
       Everything to do with where the camera stands lives in BaraatViews. */
    function frameCamera(camera, controls) {
        views() && views().attach(camera, controls);
    }

    window.Baraat = Object.freeze({
        start, update, clear, frameCamera,
        fitCamera() { views() && views().fitCamera(); }
    });
}());
