/* Where the camera stands.
 *
 * There is one free camera -- the orbiting one the app has always had, which
 * frames the whole celebration and follows it down the road -- and four fixed
 * ones that hold a chosen shot for you. A fixed camera is not really "fixed":
 * it keeps its framing while the party moves, it just does not take orders from
 * the mouse.
 *
 * Driving the camera works by writing camera.position and controls.target and
 * then letting the app's own controls.update() point the camera at that target.
 * That runs after this code every frame, so setting both is enough, and there is
 * no fight between the two.
 */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        // The free camera, fitting the whole party on screen.
        margin: 1.12,
        headroom: 1.6,
        portraitElevation: 0.72, // Radians (about 41 degrees) on a tall, narrow screen.
        minDistance: 9,
        maxDistance: 40,

        // In front of the soloist and above the heads watching them.
        stageDistance: 5.4,
        stageHeight: 3.3,
        stageLook: 1.2,          // Aim at the chest, not the feet.

        // Behind the back row, high enough to see over everybody.
        crowdBack: 7.5,
        crowdHeight: 7.5,
        crowdLook: 1.3,

        // Down the road ahead of the truck, looking back at the procession.
        frontAhead: 9.5,
        frontHeight: 4.2,
        frontSide: 2.4,          // A little off centre reads better than dead on.
        frontLook: 1.5,

        // Standing in the crowd, at somebody's eye level.
        povEye: 0.9,             // Share of the character's height.
        povAhead: 0.12,          // A little in front of the eyes.
        povClearOfTruck: 1.1,    // Room to leave between them and the vehicle's body.
        povStandBack: 4,         // Room to leave from the truck's body, or the soloist.
        povSightline: 0.75,      // How near the eyeline another dancer has to be to block it.
        povBlockRange: 2.6,      // Only somebody this close actually fills the view.
        povEase: 7,              // Higher is snappier; this is a per-second rate.

        followEase: 9            // How quickly a fixed camera keeps up with the party.
    });

    /* The labels are stacked one letter per line in a 26px column, so they have
       to be short; the title is what actually explains each one. */
    const VIEWS = Object.freeze([
        { id: 'free', label: 'FREE', title: 'Free camera: drag to orbit, scroll to zoom' },
        { id: 'stage', label: 'SOLO', title: 'In front of the spotlight dancer, above the crowd' },
        { id: 'crowd', label: 'BACK', title: 'Behind the crowd, high enough to see everyone' },
        { id: 'front', label: 'FRONT', title: 'Ahead of the truck, looking back at the baraat' },
        { id: 'pov', label: 'POV', title: 'From the eyes of somebody in the crowd' }
    ]);

    let framing = null;      // { camera, controls, ... } once the opening camera exists.
    let followX = null;      // Party centre last frame, for the free camera's follow.
    let current = 'free';
    let povDancer = null;
    let borrowed = null;     // The dancer whose model is hidden while we use their eyes.
    let snap = true;         // Cut to the new shot rather than gliding to it.
    const place = new THREE.Vector3();
    const aim = new THREE.Vector3();

    /* ------------------------------------------------------------ the subject */

    function partyBounds() {
        const truck = window.BaraatStage.truck;
        const crowd = window.BaraatCrowd;
        const shape = crowd && crowd.bounds();
        if (!shape) return { centerX: truck.x, centerZ: truck.z, halfX: 3.2, halfZ: 2.2 };
        return shape;
    }

    function soloist() {
        const crowd = window.BaraatCrowd;
        const stage = window.BaraatStage;
        if (!crowd || stage.mode !== stage.MODES.spotlight) return null;
        return crowd.soloist;
    }

    /* --------------------------------------------------------- the free camera */

    /* On a phone held upright the crowd is seen almost edge on, and everyone hides
       behind the person in front. Tall, narrow screens therefore look down into
       the party more steeply; wide screens keep the angle chosen in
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

    function fitCamera() {
        if (!framing || current !== 'free') return;
        const { camera, controls } = framing;
        /* A camera whose canvas has not been sized yet has an aspect of zero or
           NaN. Fitting to that produces a nonsense distance -- and a NaN position
           never recovers, because every later comparison against it is false, so
           the scene stays blank forever. Wait for a real viewport instead. */
        if (!(camera.aspect > 0) || !Number.isFinite(camera.aspect)) return;
        const bounds = partyBounds();
        /* The party is a long, shallow rectangle, not a ball, so fitting a sphere
           around it would push the camera much further back than it needs to be
           and leave the crowd tiny. Each screen axis is fitted separately and the
           camera takes whichever of the two distances is larger. */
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

    /* ------------------------------------------------------- the fixed cameras */

    /* Each of these fills `place` with where the camera should stand and `aim`
       with what it should be looking at. Everything is worked out from where the
       party is right now, so the shot holds as the baraat moves down the road. */

    function stageShot() {
        const star = soloist();
        if (!star) return partyShot(); // Nobody in the spotlight: frame the party.
        const at = star.holder.position;
        const yaw = star.holder.rotation.y;
        // The soloist faces the crowd, so standing on that side is standing in
        // front of them -- above the heads of the people watching.
        place.set(at.x + Math.sin(yaw) * CONFIG.stageDistance, CONFIG.stageHeight,
                  at.z + Math.cos(yaw) * CONFIG.stageDistance);
        aim.set(at.x, CONFIG.stageLook, at.z);
    }

    function partyShot() {
        const bounds = partyBounds();
        place.set(bounds.centerX, CONFIG.stageHeight + 1.5, bounds.centerZ + bounds.halfZ + CONFIG.stageDistance);
        aim.set(bounds.centerX, CONFIG.stageLook, bounds.centerZ);
    }

    function crowdShot() {
        const bounds = partyBounds();
        const back = bounds.centerX - bounds.halfX;
        place.set(back - CONFIG.crowdBack, CONFIG.crowdHeight, bounds.centerZ);
        // Look past the back row towards the truck, so the whole party is in shot.
        aim.set(bounds.centerX + bounds.halfX * 0.35, CONFIG.crowdLook, bounds.centerZ);
    }

    function frontShot() {
        const stage = window.BaraatStage;
        const truck = stage.truck;
        const bounds = partyBounds();
        const nose = truck.x + stage.TRUCK.length / 2;
        place.set(nose + CONFIG.frontAhead, CONFIG.frontHeight, truck.z + CONFIG.frontSide);
        aim.set(bounds.centerX + bounds.halfX * 0.4, CONFIG.frontLook, bounds.centerZ);
    }

    /* What everybody is here to look at: the soloist if there is one, otherwise
       the band truck. */
    function focusPoint() {
        const star = soloist();
        if (star) return { x: star.holder.position.x, z: star.holder.position.z, y: CONFIG.stageLook };
        // Otherwise the band: the deck of the truck, not its wheels.
        const truck = window.BaraatStage.truck;
        return { x: truck.x, z: truck.z, y: 2.3 };
    }

    // How far a point is from the truck's body, rather than from its centre.
    function clearOfTruck(point) {
        const stage = window.BaraatStage;
        const truck = stage.truck;
        const outX = Math.max(0, Math.abs(point.x - truck.x) - stage.TRUCK.length / 2);
        const outZ = Math.max(0, Math.abs(point.z - truck.z) - stage.TRUCK.halfWidth);
        return Math.hypot(outX, outZ);
    }

    /* Where a point falls relative to the line between two others, on the ground
       plane: how far along that line it sits (0 at `from`, 1 at `to`) and how far
       off to the side. Both are needed -- somebody standing beside you is not in
       the way, however close to the truck they are. */
    function onSegment(point, from, to) {
        const runX = to.x - from.x, runZ = to.z - from.z;
        const span = runX * runX + runZ * runZ;
        const along = span > 0 ? ((point.x - from.x) * runX + (point.z - from.z) * runZ) / span : 0;
        const held = Math.min(1, Math.max(0, along));
        return { along: along, off: Math.hypot(point.x - (from.x + runX * held), point.z - (from.z + runZ * held)) };
    }

    /* Somebody in the crowd whose eyes we borrow.
     *
     * Being in a crowd means people in front of you, but a whole shot of the back
     * of one head is no shot at all. Candidates are scored by how many others
     * stand in the corridor between them and whatever the crowd is watching, and
     * the clearest view wins, nearest to the action breaking any tie. Anyone
     * pressed against the truck is skipped, or the shot is a wheel arch.
     *
     * Chosen when the view is selected, and again when the party changes what it
     * is doing, so it does not wander about in between. */
    /* Whoever's eyes we are using has their model hidden, the way a first-person
       camera always does. Heads here range from a human skull to a whole
       watermelon, so there is no distance in front of the face that clears every
       one of them; not drawing the body is the only reliable answer. */
    function borrow(dancer) {
        release();
        borrowed = dancer;
        if (borrowed) borrowed.holder.visible = false;
    }

    function release() {
        if (borrowed) borrowed.holder.visible = true;
        borrowed = null;
    }

    function pickPovDancer() {
        const crowd = window.BaraatCrowd;
        const dancers = (crowd && crowd.dancers) || [];
        release();
        if (!dancers.length) { povDancer = null; return; }
        const focus = focusPoint();
        const star = soloist();
        const truck = window.BaraatStage.truck;

        let best = null, bestScore = Infinity, fallback = null, fallbackAway = Infinity;
        for (const dancer of dancers) {
            if (dancer === crowd.soloist) continue;
            const at = dancer.holder.position;
            const away = Math.hypot(at.x - focus.x, at.z - focus.z);
            if (away < fallbackAway) { fallbackAway = away; fallback = dancer; }
            if (clearOfTruck(at) < CONFIG.povClearOfTruck) continue;
            // Measured from the truck's body, not its centre: standing four units
            // from the middle of a five-metre truck is standing against it.
            const room = star ? away : clearOfTruck(at);

            /* Standing in a crowd means people in front of you, and that is the
               point of the shot -- what ruins it is somebody close enough to fill
               the frame. Only near blockers are counted; the rest are the party. */
            let blocking = 0;
            for (const other of dancers) {
                if (other === dancer || other === crowd.soloist) continue;
                const at2 = other.holder.position;
                if (Math.hypot(at2.x - at.x, at2.z - at.z) > CONFIG.povBlockRange) continue;
                const where = onSegment(at2, at, focus);
                // Beside us or past the target: not in the way.
                if (where.along <= 0.02 || where.along >= 0.98) continue;
                if (where.off < CONFIG.povSightline) blocking++;
            }
            /* Standing back the right distance matters most -- too close and the
               truck is a white wall, too far and the party is specks -- so that
               term is squared and a near blocker or two only breaks ties. Without
               a soloist the crowd is behind the truck, so standing ahead of it
               means watching the party from outside it. */
            const facingWrongWay = star || at.x < truck.x ? 0 : 8;
            const room2 = (room - CONFIG.povStandBack) * (room - CONFIG.povStandBack);
            const score = blocking * 3 + facingWrongWay + room2;
            if (score < bestScore) { bestScore = score; best = dancer; }
        }
        povDancer = best || fallback;
        borrow(povDancer);
    }

    function povShot() {
        const crowd = window.BaraatCrowd;
        if (!povDancer || (crowd && crowd.dancers.indexOf(povDancer) === -1)) pickPovDancer();
        if (!povDancer) { crowdShot(); return; }
        const at = povDancer.holder.position;
        const yaw = povDancer.holder.rotation.y;
        // Every dancer is normalised to the same height, so that is the honest
        // source for eye level; their march bob rides along on root.position.y.
        const tall = (window.BaraatCrowd && window.BaraatCrowd.CONFIG.targetHeight) || 1.95;
        const eye = tall * CONFIG.povEye + (povDancer.root ? povDancer.root.position.y : 0);
        // Stand at their eyes, a little in front of the face so we are not inside
        // their own head. The bob of their march comes along with it.
        place.set(at.x + Math.sin(yaw) * CONFIG.povAhead, eye, at.z + Math.cos(yaw) * CONFIG.povAhead);
        // Watch whatever they are watching: the soloist, or the band truck.
        const focus = focusPoint();
        aim.set(focus.x, focus.y, focus.z);
    }

    const SHOTS = { stage: stageShot, crowd: crowdShot, front: frontShot, pov: povShot };

    /* ----------------------------------------------------------------- driving */

    // Exponential easing that behaves the same at any frame rate.
    function ease(rate, step) {
        return 1 - Math.exp(-rate * step);
    }

    function isReal(point) {
        return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z);
    }

    function driveFixed(step) {
        const { camera, controls } = framing;
        const shot = SHOTS[current];
        if (!shot) return;
        shot();
        controls.enabled = false;
        /* A shot that cannot be worked out -- because whatever it was following
           has gone -- must not be written to the camera. One NaN there is
           permanent: every later comparison against it is false, so the camera
           never recovers and the screen stays black. Hold the last good frame. */
        if (!isReal(place) || !isReal(aim)) return;
        if (snap) {
            camera.position.copy(place);
            controls.target.copy(aim);
            snap = false;
            return;
        }
        const rate = current === 'pov' ? CONFIG.povEase : CONFIG.followEase;
        const amount = ease(rate, step);
        camera.position.lerp(place, amount);
        controls.target.lerp(aim, amount);
    }

    /* ------------------------------------------------------------ the switcher */

    function select(id) {
        if (!VIEWS.some(view => view.id === id)) return;
        const stage = window.BaraatStage;
        current = id;
        snap = true;
        if (id === 'pov') pickPovDancer();
        else release();
        // Asking for the soloist's camera is asking for a soloist.
        if (id === 'stage' && stage.mode !== stage.MODES.spotlight) stage.setMode(stage.MODES.spotlight);
        if (framing) {
            framing.controls.enabled = id === 'free';
            if (id === 'free') { framing.fitted = false; fitCamera(); }
        }
    }

    function cycle() {
        const at = VIEWS.findIndex(view => view.id === current);
        select(VIEWS[(at + 1) % VIEWS.length].id);
    }

    /* ---------------------------------------------------------------- lifecycle */

    function attach(camera, controls) {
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
        controls.enabled = current === 'free';
        snap = true;
        fitCamera();
    }

    function update(delta) {
        if (!framing) return;
        const step = Math.min(Math.max(delta, 0), 0.1);
        if (current === 'free') {
            framing.controls.enabled = true;
            followParty();
        } else {
            driveFixed(step);
        }
    }

    function reset() {
        release();
        framing = null;
        followX = null;
        povDancer = null;
        current = 'free';
        snap = true;
    }

    /* A ring is a very different shape from a marching column, so the free camera
       re-fits whenever the party changes what it is doing -- and the borrowed eyes
       are chosen again, because the best place to stand has just moved. */
    window.BaraatStage.onChange(() => {
        fitCamera();
        if (current === 'pov') pickPovDancer();
    });

    window.BaraatViews = Object.freeze({
        VIEWS, attach, update, select, cycle, reset, fitCamera,
        get current() { return current; }
    });
}());
