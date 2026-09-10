/* The band truck at the head of the baraat.
 *
 * The truck drives in a straight line down the road, but only while the party is
 * in procession mode (SPACE). It eases up to speed and eases back down rather than
 * snapping, and its tires always roll at the speed it is actually travelling:
 * turning a wheel of radius r through distance d is exactly d / r radians.
 *
 * The model's own forward direction is local +X, which is also the direction the
 * road runs, so the truck needs no rotation at all while heading that way.
 */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        modelUrl: 'models/baraat-car/baraat-car.glb',
        cruiseSpeed: 1.15,   // Scene units per second at full pace.
        acceleration: 0.55,  // How fast it reaches or leaves that pace.
        startX: 0,
        maxDelta: 0.1        // Longest frame step honoured, so tab switches do not teleport it.
    });

    let generation = 0;
    let car = null;
    let wheels = [];
    let position = CONFIG.startX;
    let speed = 0;
    let modelScale = 1;

    function dispose(root) {
        const geometries = new Set(), materials = new Set();
        root.traverse(part => {
            if (!part.isMesh) return;
            geometries.add(part.geometry);
            for (const material of [].concat(part.material)) materials.add(material);
        });
        geometries.forEach(geometry => geometry.dispose());
        materials.forEach(material => material.dispose());
    }

    function publish() {
        const truck = window.BaraatStage.truck;
        truck.x = position;
        truck.z = window.BaraatStage.TRUCK.laneZ;
        truck.speed = speed;
        truck.moving = speed > 0.001;
    }

    function clear() {
        generation++; // Invalidates a load that finishes after the scene has changed.
        if (car) {
            car.parent && car.parent.remove(car);
            dispose(car);
        }
        car = null;
        wheels = [];
        modelScale = 1;
        position = CONFIG.startX;
        speed = 0;
        publish();
    }

    function place() {
        car.rotation.y = 0; // Local +X already points the way the road runs.
        car.position.set(position, 0, window.BaraatStage.TRUCK.laneZ);
    }

    function start(scene) {
        clear();
        const request = generation;
        new THREE.GLTFLoader().load(CONFIG.modelUrl, gltf => {
            if (request !== generation) { dispose(gltf.scene); return; }
            const root = gltf.scene;
            const names = ['wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right'];
            const parts = names.map(name => root.getObjectByName(name));
            if (parts.some(part => !part || !(part.userData.wheelRadius > 0))) {
                dispose(root);
                console.error('Baraat car: the model is missing its prepared wheel pivots.');
                return;
            }
            car = root;
            car.name = 'baraat-car';
            /* The prepared asset is 2.8 units nose to tail. Beside dancers who are
               nearly two units tall that reads as a toy, so it is scaled up to the
               length the rest of the scene has agreed on. Scaling the whole model
               keeps its tires on the road; the rolling maths below divides by the
               same factor, because a wheel's radius is measured before scaling. */
            const measured = new THREE.Box3().setFromObject(root);
            const length = measured.max.x - measured.min.x;
            modelScale = length > 0.01 ? window.BaraatStage.TRUCK.length / length : 1;
            car.scale.setScalar(modelScale);
            wheels = parts.map(wheel => {
                // Rolling and steering need separate pivots so the axle can turn
                // without changing the axis the tire spins around. The route is
                // straight, so the steering pivots simply sit at zero.
                const steering = new THREE.Group();
                steering.name = wheel.name + '-steering';
                steering.position.copy(wheel.position);
                wheel.parent.add(steering);
                steering.add(wheel);
                wheel.position.set(0, 0, 0);
                steering.rotation.y = 0;
                return { wheel: wheel, radius: wheel.userData.wheelRadius };
            });
            /* The truck gets a contact shadow too. It is added inside the model,
               which is scaled up, so its size is divided by that same factor. */
            if (window.BaraatEnvironment) {
                const shape = window.BaraatStage.TRUCK;
                const width = shape.length * 0.94;      // A little shorter than the truck.
                const depth = shape.halfWidth * 2.3;
                const shadow = window.BaraatEnvironment.groundShadow(width / 2 / modelScale);
                shadow.scale.z = depth / width;         // The disc starts square.
                car.add(shadow);
            }

            scene.add(car);
            place();
            publish();
        }, undefined, error => {
            if (request === generation) console.error('Baraat car could not load; the dancers remain available.', error);
        });
    }

    /* Ease towards the pace this mode calls for, then move by whatever distance
       that speed covers in this frame.
     *
     * The distance is worked out from the average of the speed at the start and
     * the end of the frame, and the moment the truck reaches full pace is handled
     * separately from the rest of the frame. That is what makes a journey come out
     * the same length whether the browser managed 30 or 144 frames a second. */
    function travel(step, wanted) {
        if (speed === wanted) return speed * step;
        const direction = wanted > speed ? 1 : -1;
        const rampTime = Math.min(Math.abs(wanted - speed) / CONFIG.acceleration, step);
        const rampEnd = speed + direction * CONFIG.acceleration * rampTime;
        const distance = (speed + rampEnd) / 2 * rampTime + rampEnd * (step - rampTime);
        speed = rampEnd;
        return distance;
    }

    function update(delta) {
        if (!Number.isFinite(delta) || delta <= 0) return;
        const step = Math.min(delta, CONFIG.maxDelta);
        const stage = window.BaraatStage;
        const wanted = stage.mode === stage.MODES.procession ? CONFIG.cruiseSpeed : 0;
        const distance = travel(step, wanted) * stage.ROAD.heading;
        position += distance;
        publish();
        if (!car) return;
        place();
        for (const { wheel, radius } of wheels) {
            // Rolling forward turns the tire the negative way around its own Z axis.
            wheel.rotation.z = (wheel.rotation.z - distance / (radius * modelScale)) % (Math.PI * 2);
        }
    }

    window.BaraatCar = Object.freeze({
        start, update, clear, CONFIG,
        get position() { return position; },
        get speed() { return speed; },
        get modelScale() { return modelScale; }
    });
}());
