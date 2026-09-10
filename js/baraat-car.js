/* A scene prop for the opening party. The model's forward direction is local +X. */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        modelUrl: 'models/baraat-car/baraat-car.glb',
        speed: 0.38,       // Scene units per second.
        routeRadius: 3.4,  // Keeps the truck outside the dancers at the center.
        startAngle: 0.55
    });
    let generation = 0;
    let car = null;
    let wheels = [];
    let angle = CONFIG.startAngle;
    let rearAxleX = 0;
    let framing = null;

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

    function clear() {
        generation++; // Invalidates a load that finishes after the scene changes.
        if (car) {
            car.parent?.remove(car);
            dispose(car);
        }
        car = null;
        wheels = [];
        framing = null;
    }

    function place() {
        car.rotation.y = -angle - Math.PI / 2;
        // The rear axle follows the circle; offset the body from that reference point.
        car.position.set(
            CONFIG.routeRadius * Math.cos(angle) - rearAxleX * Math.cos(car.rotation.y),
            0,
            CONFIG.routeRadius * Math.sin(angle) + rearAxleX * Math.sin(car.rotation.y)
        );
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
            angle = CONFIG.startAngle;
            rearAxleX = parts[2].position.x;
            wheels = parts.map(wheel => {
                // Steering and rolling need separate pivots so the axle turns with the tire.
                const steering = new THREE.Group();
                steering.name = wheel.name + '-steering';
                steering.position.copy(wheel.position);
                wheel.parent.add(steering);
                steering.add(wheel);
                wheel.position.set(0, 0, 0);
                const turnRadius = CONFIG.routeRadius - steering.position.z;
                const axleOffset = steering.position.x - rearAxleX;
                steering.rotation.y = -Math.atan2(axleOffset, turnRadius);
                return { wheel, radius: wheel.userData.wheelRadius, travelRadius: Math.hypot(turnRadius, axleOffset) };
            });
            scene.add(car);
            place();
        }, undefined, error => {
            if (request === generation) console.error('Baraat car could not load; the dancers remain available.', error);
        });
    }

    function frameCamera(camera, controls) {
        framing = { camera, controls, factor: 1 };
        updateFraming();
    }

    function updateFraming() {
        if (!framing) return;
        const { camera, controls } = framing;
        const factor = Math.max(1, 1.1 / camera.aspect);
        if (Math.abs(factor - framing.factor) < 0.0001) return;
        camera.position.sub(controls.target).multiplyScalar(factor / framing.factor).add(controls.target);
        framing.factor = factor;
    }

    function update(delta) {
        updateFraming();
        if (!car || document.hidden || !Number.isFinite(delta) || delta <= 0) return;
        // Clamp long gaps (for example, after switching tabs) to prevent sudden jumps.
        const distance = CONFIG.speed * Math.min(delta, 0.1);
        const angleStep = distance / CONFIG.routeRadius;
        angle = (angle + angleStep) % (Math.PI * 2);
        place();
        for (const { wheel, radius, travelRadius } of wheels) {
            wheel.rotation.z = (wheel.rotation.z - angleStep * travelRadius / radius) % (Math.PI * 2);
        }
    }

    window.BaraatCar = Object.freeze({ start, update, clear, frameCamera });
}());
