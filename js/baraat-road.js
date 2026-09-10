/* The street the baraat walks down.
 *
 * The opening scene used to be a bare grid. This replaces it with a road: an
 * asphalt strip with painted lines, a kerb on each side, and a verge beyond that.
 *
 * The party keeps moving in one direction for as long as you hold the procession,
 * so the road has to feel endless. It is not: it is one long strip that quietly
 * re-centres itself on the truck. Because it only ever jumps by a whole number of
 * texture tiles, the painted markings land in exactly the same place after a jump
 * and the move is invisible.
 */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        length: 260,      // Scene units of road built at once; fog hides both ends.
        tileLength: 8,    // World length of one repeat of the painted texture.
        vergeWidth: 26,   // Ground either side of the kerbs.
        kerbHeight: 0.11,
        asphalt: '#2b2b30',
        paint: '#e8e2d0',
        kerbColor: 0xb9b2a4,
        vergeColor: 0x3a3327
    });

    let group = null;
    let texture = null;
    let hiddenGrids = []; // The app's own grids, put away while the road is up.

    /* One tile of road, drawn in 2D and then repeated along the street.
       The canvas is as wide as the road and as long as one tile. */
    function paintTile(roadWidth) {
        const pixelsPerUnit = 32;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(CONFIG.tileLength * pixelsPerUnit);
        canvas.height = Math.round(roadWidth * pixelsPerUnit);
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = CONFIG.asphalt;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Speckle, so a large flat surface does not read as a solid colour.
        for (let i = 0; i < 2600; i++) {
            const grey = 40 + Math.random() * 34;
            ctx.fillStyle = 'rgba(' + grey + ',' + grey + ',' + (grey + 4) + ',0.5)';
            ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 2, 2);
        }

        ctx.fillStyle = CONFIG.paint;
        const edge = Math.round(0.16 * pixelsPerUnit);
        const inset = Math.round(0.5 * pixelsPerUnit);
        ctx.globalAlpha = 0.8;
        ctx.fillRect(0, inset, canvas.width, edge);                          // Both solid edge lines.
        ctx.fillRect(0, canvas.height - inset - edge, canvas.width, edge);
        // One dash per tile keeps the pattern seamless when the texture repeats.
        ctx.globalAlpha = 0.62;
        ctx.fillRect(canvas.width * 0.15, canvas.height / 2 - edge / 2, canvas.width * 0.45, edge);
        ctx.globalAlpha = 1;

        const map = new THREE.CanvasTexture(canvas);
        map.wrapS = THREE.RepeatWrapping;
        map.wrapT = THREE.ClampToEdgeWrapping;
        map.repeat.set(CONFIG.length / CONFIG.tileLength, 1);
        map.anisotropy = 4;
        return map;
    }

    function flatPlane(width, depth, material, y) {
        const mesh = new THREE.Mesh(new THREE.PlaneBufferGeometry(width, depth), material);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = y;
        return mesh;
    }

    function dispose(root) {
        root.traverse(part => {
            if (!part.isMesh) return;
            part.geometry.dispose();
            for (const material of [].concat(part.material)) material.dispose();
        });
    }

    function start(scene) {
        clear();
        const road = window.BaraatStage.ROAD;
        const roadWidth = road.halfWidth * 2;
        group = new THREE.Group();
        group.name = 'baraat-road';

        texture = paintTile(roadWidth);
        group.add(flatPlane(CONFIG.length, roadWidth, new THREE.MeshStandardMaterial({
            map: texture, roughness: 0.95, metalness: 0
        }), road.surfaceY));

        const vergeMaterial = new THREE.MeshStandardMaterial({ color: CONFIG.vergeColor, roughness: 1, metalness: 0 });
        const kerbMaterial = new THREE.MeshStandardMaterial({ color: CONFIG.kerbColor, roughness: 0.85, metalness: 0 });
        for (const side of [-1, 1]) {
            const verge = flatPlane(CONFIG.length, CONFIG.vergeWidth, vergeMaterial, road.surfaceY - 0.001);
            verge.position.z = side * (road.halfWidth + CONFIG.vergeWidth / 2);
            group.add(verge);

            const kerb = new THREE.Mesh(
                new THREE.BoxBufferGeometry(CONFIG.length, CONFIG.kerbHeight, 0.26),
                kerbMaterial
            );
            kerb.position.set(0, CONFIG.kerbHeight / 2, side * (road.halfWidth + 0.13));
            group.add(kerb);
        }

        scene.add(group);
        update();
    }

    /* Put away the app's own floor and walls.
     *
     * Without a road the app draws its editing box: a GridHelper floor, a second
     * one just under it, and four more standing on edge to mark the eight-unit
     * area a model can be dragged around in. The floor sits a millimetre under
     * the asphalt, which is inside the depth buffer's precision, so it shows
     * through in patches; the walls stand in mid-air across a street that is 260
     * units long. None of it belongs to a procession.
     *
     * Every GridHelper in the scene is hidden, which is precise as well as simple:
     * the road is built from planes and boxes, so nothing of ours is a GridHelper.
     *
     * This has to be re-checked each frame rather than done once. Setting a scene
     * does not hide the grid, it throws the old one away and builds a new one, and
     * the opening scene is set just after the road is built -- so hiding it once,
     * at the start, hid a grid that was about to be replaced. */
    function hideAppGrids() {
        const scene = group && group.parent;
        if (!scene) return;
        scene.traverse(part => {
            if (part.type !== 'GridHelper' || !part.material || !part.material.visible) return;
            hiddenGrids.push(part);
            part.material.visible = false;
        });
    }

    function restoreAppGrids() {
        for (const grid of hiddenGrids) {
            if (grid.material) grid.material.visible = true;
        }
        hiddenGrids = [];
    }

    function update() {
        if (!group) return;
        hideAppGrids();
        // Snap to whole tiles so the painted markings never appear to slide.
        const truckX = window.BaraatStage.truck.x;
        group.position.x = Math.round(truckX / CONFIG.tileLength) * CONFIG.tileLength;
    }

    function clear() {
        if (group) {
            group.parent && group.parent.remove(group);
            dispose(group);
        }
        if (texture) texture.dispose();
        group = null;
        texture = null;
        restoreAppGrids();
    }

    window.BaraatRoad = Object.freeze({ start, update, clear, CONFIG });
}());
