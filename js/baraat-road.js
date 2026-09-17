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
        asphalt: '#232327',
        paint: '#d8d2c2',
        kerbColor: 0x3b352f,
        vergeColor: 0x121013,   // Dark: it is a huge surface and should not shout.

        /* Street furniture. Both spacings divide tileLength, so they land in the
           same place after the road re-centres and the jump stays invisible. */
        railSpacing: 4,
        railHeight: 0.92,
        railColor: 0x4a4148,
        lampSpacing: 16,
        lampHeight: 4.6,
        lampReach: 0.9,       // How far the head leans out over the road.
        lampColor: 0x2a252e,
        lampGlow: 0xffcf8a,
        lampPoolRadius: 2.7,    // The patch of road a lamp appears to light.
        lampPoolColor: 0xffb45e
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
            const grey = 30 + Math.random() * 28;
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

    /* Railings and lamp posts down both kerbs.
     *
     * There are a couple of hundred of these along 260 units of street, so each
     * kind is one InstancedMesh: one draw call for every railing post, one for
     * every lamp pole, one for every lamp head. They hang off the road group, so
     * they re-centre with it and cost nothing to move. */
    function addStreetFurniture(group, road) {
        const from = -CONFIG.length / 2, span = CONFIG.length;
        const railPosts = Math.floor(span / CONFIG.railSpacing);
        const lamps = Math.floor(span / CONFIG.lampSpacing);
        const at = new THREE.Object3D();

        const railMaterial = new THREE.MeshStandardMaterial({ color: CONFIG.railColor, roughness: 0.7, metalness: 0.2 });
        const posts = new THREE.InstancedMesh(
            new THREE.BoxBufferGeometry(0.07, CONFIG.railHeight, 0.07), railMaterial, railPosts * 2);
        posts.frustumCulled = false;
        let slot = 0;
        for (const side of [-1, 1]) {
            for (let i = 0; i < railPosts; i++) {
                at.position.set(from + i * CONFIG.railSpacing, CONFIG.railHeight / 2,
                    side * (road.halfWidth + 0.55));
                at.rotation.set(0, 0, 0);
                at.updateMatrix();
                posts.setMatrixAt(slot++, at.matrix);
            }
        }
        group.add(posts);

        // The rail itself is long and straight, so it is just two boxes.
        for (const side of [-1, 1]) {
            const rail = new THREE.Mesh(
                new THREE.BoxBufferGeometry(span, 0.06, 0.06), railMaterial);
            rail.position.set(0, CONFIG.railHeight, side * (road.halfWidth + 0.55));
            rail.frustumCulled = false;
            group.add(rail);
        }

        /* At night the lamps have to look like they are doing something. Real
           lights would mean thirty-odd of them, and every extra light recompiles
           every material in the scene, so each lamp gets a warm patch of light
           painted on the road instead -- all of them in one draw call. */
        const pools = new THREE.InstancedMesh(
            new THREE.PlaneBufferGeometry(CONFIG.lampPoolRadius * 2, CONFIG.lampPoolRadius * 2),
            new THREE.MeshBasicMaterial({
                map: glowTexture(), color: CONFIG.lampPoolColor, transparent: true,
                opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false, fog: true
            }), lamps * 2);
        pools.frustumCulled = false;
        pools.renderOrder = 2;

        const poleMaterial = new THREE.MeshStandardMaterial({ color: CONFIG.lampColor, roughness: 0.6, metalness: 0.3 });
        const poles = new THREE.InstancedMesh(
            new THREE.CylinderBufferGeometry(0.06, 0.09, CONFIG.lampHeight, 6), poleMaterial, lamps * 2);
        // The heads glow on their own rather than needing a light each: fifty-odd
        // point lights would recompile every material in the scene.
        const heads = new THREE.InstancedMesh(
            new THREE.SphereBufferGeometry(0.15, 10, 8),
            new THREE.MeshBasicMaterial({ color: CONFIG.lampGlow, fog: true }), lamps * 2);
        poles.frustumCulled = heads.frustumCulled = false;
        slot = 0;
        for (const side of [-1, 1]) {
            for (let i = 0; i < lamps; i++) {
                const x = from + (i + 0.5) * CONFIG.lampSpacing;
                const z = side * (road.halfWidth + 0.95);
                at.rotation.set(0, 0, 0);
                at.position.set(x, CONFIG.lampHeight / 2, z);
                at.updateMatrix();
                poles.setMatrixAt(slot, at.matrix);
                at.position.set(x, CONFIG.lampHeight - 0.15, z - side * CONFIG.lampReach);
                at.updateMatrix();
                heads.setMatrixAt(slot, at.matrix);
                // The pool lies flat on the road, under the head.
                at.rotation.set(-Math.PI / 2, 0, 0);
                at.position.set(x, 0.02, z - side * CONFIG.lampReach);
                at.updateMatrix();
                pools.setMatrixAt(slot, at.matrix);
                slot++;
            }
        }
        group.add(poles);
        group.add(heads);
        group.add(pools);
    }

    /* A soft round patch, white so it can be tinted by whatever uses it. */
    function glowTexture() {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        const glow = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
        glow.addColorStop(0, 'rgba(255,255,255,0.9)');
        glow.addColorStop(0.4, 'rgba(255,255,255,0.32)');
        glow.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, size, size);
        return new THREE.CanvasTexture(canvas);
    }

    function dispose(root) {
        const geometries = new Set(), materials = new Set();
        root.traverse(part => {
            if (!part.isMesh && !part.isInstancedMesh) return;
            geometries.add(part.geometry);
            for (const material of [].concat(part.material)) materials.add(material);
        });
        geometries.forEach(geometry => geometry.dispose());
        materials.forEach(material => material.dispose());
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

        addStreetFurniture(group, road);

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
        /* Two levels deep, not a full traverse: the app hangs its grids off the
           scene or off a container just inside it, while a full traverse would
           walk every bone of 52 skeletons on every frame, which measured at about
           two milliseconds of nothing useful. */
        for (const child of scene.children) {
            hideIfGrid(child);
            for (const grandchild of child.children) hideIfGrid(grandchild);
        }
    }

    function hideIfGrid(part) {
        if (part.type !== 'GridHelper' || !part.material || !part.material.visible) return;
        hiddenGrids.push(part);
        part.material.visible = false;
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
