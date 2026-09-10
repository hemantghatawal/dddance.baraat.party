/* Every dancing character in the catalog, celebrating around the band truck.
 *
 * This is a scene system, not an editor system. The app's seven editable model
 * slots (_G.UMODELS) are left exactly as they are; the crowd loads everyone else
 * itself, so the number of dancers is limited only by the catalog. Nobody is
 * dropped to fit a slot count.
 *
 * What happens here, in order:
 *   1. Read the catalog and work out who can dance.
 *   2. Give each of them a dance clip that suits a street celebration.
 *   3. Lay out standing places around the truck.
 *   4. Load the models a few at a time, so the page stays responsive.
 *   5. Every frame, move each dancer towards its place and run its clip.
 */
(function () {
    'use strict';

    const CONFIG = Object.freeze({
        targetHeight: 1.95,   // Scene units, so every character is roughly person-sized.
        spacingX: 1.45,       // Room between rows, front to back.
        spacingZ: 1.38,       // Room between neighbours, across the street.
        frontRow: 2.2,        // The front row draws level with the truck's cab.
        sideMargin: 0.6,      // Keeps the outer dancers off the kerbs.
        jitter: 0.3,          // Slot positions are nudged so rows do not look ruled.
        concurrentLoads: 4,   // Downloads in flight at once.
        mobileConcurrentLoads: 2,
        walkSpeed: 1.75,      // Fastest a dancer closes on their place, units/second.
        turnSpeed: 3.4,       // Radians per second when turning to face something.
        timingSpread: 0.14,   // +/- variation in playback rate, so nobody is in lockstep.
        facingJitter: 0.4,    // Radians of "not everyone stands perfectly square".
        modelForward: 0       // Extra yaw if the character models face away from +Z.
    });

    /* Clips are ranked by how well they read as street celebration. Anything not
       listed still gets used -- the point is to prefer arms-up joy over lying on
       the floor, not to exclude anyone. */
    const CLIP_RANK = [
        // Celebratory, upright, arms high: the closest this library gets to a baraat.
        ['cheer', 'cheering', 'raise roof', 'raiseroof', 'roof raise', 'ymca', 'party mode',
         'partymode', 'party time', 'boogie', 'swing', 'samba', 'salsa', 'salse', 'salsa1',
         'groove', 'groovy', 'housey', 'jazz1', 'vibes', 'dance', 'dancing', 'dancing 1'],
        // Bouncy and stepping: still upright, plenty of movement.
        ['hot stepper', 'hard step', 'hardstep', 'stomper', 'footwork', 'side step', 'shuffle',
         'twist', 'shimmy', 'wave', 'snake', 'da dip', 'dadip', 'da-dip', 'dip', 'get low',
         'hip hop 1', 'hip hop 2', 'hip hop 3', 'hip1', 'hip2', 'hip3', 'gangnam', 'cancan',
         'can can', 'twerk', 'guitar', 'drumming', 'bars', 'ladies man', 'catwalk', 'spin'],
        // Slower or more static, but perfectly fine in a crowd.
        ['lazy stepper', 'lazy step', 'smooth', 'roboto', 'windup', 'wind up', 'ready',
         'chicken', 'head bang', 'neck', 'kick', 'magic', 'phone', 'leaner', 'chill'],
        // Floor work and breaking: great to have a few of, less good as the whole crowd.
        ['bboy', 'b-boy', 'breakin', 'break', 'head spin', 'splits', 'floor', 'thrash', 'wall flip']
    ];
    // Clips that read as something going wrong rather than someone celebrating.
    const CLIP_AVOID = ['falling', 'laying', 'ouch', 'seizure', 'drug', 'took too much',
                        'slo mo', 'restless', 'floating', 'hacking', 'slip', 'impact', 'bars'];

    let generation = 0;
    let scene = null;
    let dancers = [];
    let slots = [];
    let queue = [];
    let inFlight = 0;
    let loadedCount = 0;
    let castSize = 0;
    let failed = [];
    let guests = [];          // The app's own editor models, marching with us.
    let guestSlots = [];      // Places held open for them.
    let releasedGuests = new Set();

    /* ---------------------------------------------------------------- helpers */

    // A repeatable "random" number, so the same character always gets the same
    // dance, place and timing. Nothing here should change between page loads.
    function seedFrom(text) {
        let hash = 2166136261;
        for (let i = 0; i < text.length; i++) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return hash >>> 0;
    }

    function randomizer(seed) {
        let state = seed || 1;
        return function () {
            state |= 0; state = state + 0x6D2B79F5 | 0;
            let t = Math.imul(state ^ state >>> 15, 1 | state);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

    function isMobile() {
        return !!(window._G && _G.MYDETECT && _G.MYDETECT.is_mobile);
    }

    /* -------------------------------------------------------------- the cast */

    /* Everyone in the catalog who is an animated character rather than a prop.
       "irl" entries are people too, so they are in. Static objects -- the couch,
       the pizza, the chess set -- are not, and neither are the animated props
       (disco ball, cards, cubes), which have no skeleton to dance with. */
    function catalog() {
        const source = (window._G && _G.MODELS) || [];
        const seen = new Set();
        const cast = [];
        for (const model of source) {
            if (!model || model.kind !== 'animated' || model.category === 'objects') continue;
            if (!model.dances || !model.dances.length) continue;
            if (seen.has(model.uid)) continue; // The catalog lists henryporter1 twice.
            seen.add(model.uid);
            cast.push(model);
        }
        cast.sort((a, b) => (a.uid < b.uid ? -1 : 1)); // The app shuffles _G.MODELS; we want a stable cast.
        return cast;
    }

    // Characters the app itself is already showing in its editor slots. Loading
    // them again would put the same person on the street twice.
    function alreadyOnStage() {
        const taken = new Set();
        const models = (window._G && _G.MODELS) || [];
        const defaults = (window._G && _G.DEFAULT_SCENE && _G.DEFAULT_SCENE.models) || [];
        for (const entry of defaults) {
            for (const model of models) {
                if ((model.dances || []).some(dance => dance.uid === entry.uid)) taken.add(model.uid);
            }
        }
        return taken;
    }

    function rankOf(danceName) {
        const name = String(danceName || '').toLowerCase().trim();
        if (CLIP_AVOID.indexOf(name) !== -1) return CLIP_RANK.length + 1;
        for (let tier = 0; tier < CLIP_RANK.length; tier++) {
            if (CLIP_RANK[tier].indexOf(name) !== -1) return tier;
        }
        return CLIP_RANK.length; // Unlisted: better than the avoid list, worse than the rest.
    }

    /* This character's dances, best first.
     *
     * Within a tier the order is shuffled per character, so a crowd of forty-eight
     * does not turn into forty-eight copies of "Cheer". The whole list is returned
     * rather than just the winner because a handful of catalog entries point at
     * files that are not on disk; if the first choice will not load, the loader
     * walks down this list instead of dropping the character. */
    function rankedDances(model, random) {
        return model.dances
            .map((dance, index) => ({ dance: dance, rank: rankOf(dance.dance), toss: random(), index: index }))
            .sort((a, b) => a.rank - b.rank || a.toss - b.toss || a.index - b.index)
            .map(entry => entry.dance);
    }

    /* ----------------------------------------------------------- the formation */

    /* Standing places, measured from the truck rather than from the world, so the
       whole formation travels with the truck for free once it starts moving.
     *
     * Rows start level with the cab and fill in backwards. The first rows can only
     * use the strip of road the truck is not standing on, which is exactly what a
     * baraat looks like: a few people walking alongside the band, the rest of the
     * crowd packed in behind. Alternate rows are offset by half a step so nobody is
     * hidden directly behind someone else. */
    function buildSlots(count) {
        const road = window.BaraatStage.ROAD;
        const usable = road.halfWidth - CONFIG.sideMargin;
        const columns = Math.max(3, Math.floor((usable * 2) / CONFIG.spacingZ) + 1);
        const random = randomizer(seedFrom('baraat-formation'));
        const places = [];
        const truckHalfLength = window.BaraatStage.TRUCK.length / 2 + 0.35;
        const truckHalfWidth = window.BaraatStage.TRUCK.halfWidth + 0.35;

        for (let row = 0; places.length < count; row++) {
            const stagger = (row % 2) * CONFIG.spacingZ * 0.5;
            const dx = CONFIG.frontRow - row * CONFIG.spacingX;
            for (let column = 0; column < columns && places.length < count; column++) {
                const dz = -usable + stagger + column * CONFIG.spacingZ;
                if (dz > usable) continue;
                // Never stand where the truck is.
                const nearTruck = Math.abs(dx) < truckHalfLength &&
                    Math.abs(dz - window.BaraatStage.truck.z) < truckHalfWidth;
                if (nearTruck) continue;
                places.push({
                    dx: dx + (random() - 0.5) * CONFIG.jitter,
                    dz: dz + (random() - 0.5) * CONFIG.jitter,
                    row: row
                });
            }
        }
        return places;
    }

    /* --------------------------------------------------------------- loading */

    function disposeRoot(root) {
        const geometries = new Set(), materials = new Set(), textures = new Set();
        root.traverse(part => {
            if (!part.isMesh && !part.isSkinnedMesh) return;
            geometries.add(part.geometry);
            for (const material of [].concat(part.material)) {
                materials.add(material);
                for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
                    if (material[key]) textures.add(material[key]);
                }
            }
        });
        textures.forEach(texture => texture.dispose());
        geometries.forEach(geometry => geometry.dispose());
        materials.forEach(material => material.dispose());
    }

    /* How tall this character actually stands.
     *
     * Two measurements are needed. Most models are sized by their mesh, but a few
     * (Ackbub, for one) have a small mesh stretched over a much larger skeleton,
     * and measuring only the mesh would leave them towering over everyone. Taking
     * whichever of the two is bigger sizes both kinds correctly. */
    function measure(root) {
        root.updateMatrixWorld(true);
        const bounds = new THREE.Box3().setFromObject(root);
        const point = new THREE.Vector3();
        let boneTop = -Infinity, boneBottom = Infinity;
        root.traverse(part => {
            if (!part.isBone) return;
            part.getWorldPosition(point);
            boneTop = Math.max(boneTop, point.y);
            boneBottom = Math.min(boneBottom, point.y);
        });
        const meshHeight = bounds.isEmpty() ? 0 : bounds.max.y - bounds.min.y;
        const boneHeight = boneTop > boneBottom ? boneTop - boneBottom : 0;
        // A skeleton stops at the top of the skull, so allow a little for the head.
        const height = Math.max(meshHeight, boneHeight * 1.08);
        const floor = Math.min(bounds.isEmpty() ? 0 : bounds.min.y, boneBottom);
        return { height: height > 0.001 ? height : 1, floor: Number.isFinite(floor) ? floor : 0 };
    }

    function addDancer(model, dance, slot, gltf) {
        const random = randomizer(seedFrom(model.uid));
        const root = gltf.scene;
        const holder = new THREE.Group();       // Moved and turned by us.
        holder.name = 'baraat-dancer-' + model.uid;

        const { height, floor } = measure(root);
        const scale = CONFIG.targetHeight / height;
        root.scale.setScalar(scale);
        root.position.y = -floor * scale;       // Put their feet on the road.
        holder.add(root);

        const mixer = new THREE.AnimationMixer(root);
        const clip = gltf.animations && gltf.animations[0];
        let action = null;
        if (clip) {
            action = mixer.clipAction(clip);
            action.play();
            // Start everyone at a different point in their loop, at a slightly
            // different rate. Without this a crowd looks like a chorus line.
            action.time = random() * clip.duration;
            action.timeScale = 1 + (random() - 0.5) * 2 * CONFIG.timingSpread;
            mixer.update(0.001);
        }

        const dancer = {
            uid: model.uid,
            name: model.name,
            danceName: dance.dance,
            root: root,
            holder: holder,
            mixer: mixer,
            action: action,
            slot: slot,
            scale: scale,
            height: CONFIG.targetHeight,
            facingJitter: 0,
            random: random
        };
        dancer.facingJitter = (random() - 0.5) * CONFIG.facingJitter;
        const truck = window.BaraatStage.truck;
        holder.position.set(truck.x + slot.dx, 0, slot.dz);
        holder.rotation.y = wantedFacing(dancer);
        scene.add(holder);
        dancers.push(dancer);
    }

    /* In a baraat you face the music, so a resting dancer turns towards the truck.
       atan2(dx, dz) is the yaw that aims the model's local +Z at the target. */
    function wantedFacing(dancer) {
        return aimAt(dancer.holder.position.x, dancer.holder.position.z) + dancer.facingJitter;
    }

    function pump() {
        const limit = isMobile() ? CONFIG.mobileConcurrentLoads : CONFIG.concurrentLoads;
        while (inFlight < limit && queue.length) {
            const job = queue.shift();
            const dance = job.candidates[job.attempt];
            inFlight++;
            const request = generation;
            new THREE.GLTFLoader().load(dance.file, gltf => {
                inFlight--;
                if (request !== generation) { disposeRoot(gltf.scene); return; }
                try {
                    addDancer(job.model, dance, job.slot, gltf);
                    loadedCount++;
                } catch (error) {
                    console.error('Baraat crowd: could not place ' + job.model.uid, error);
                }
                pump();
            }, undefined, error => {
                inFlight--;
                if (request !== generation) return;
                // A few catalog entries name a file that is not there, or a texture
                // whose name does not match the one on disk. Try this character's
                // next-best dance rather than leaving them out of the baraat.
                job.attempt++;
                if (job.attempt < job.candidates.length) {
                    console.warn('Baraat crowd: ' + job.model.uid + ' could not load "' + dance.dance +
                                 '"; trying "' + job.candidates[job.attempt].dance + '" instead.', error);
                    queue.unshift(job);
                } else {
                    failed.push(job.model.uid);
                    console.error('Baraat crowd: none of ' + job.model.uid + "'s dances would load, so " +
                                  'this character is missing from the crowd.', error);
                }
                pump();
            });
        }
    }

    /* ---------------------------------------------------------------- guests */

    /* The app keeps its own seven editable model slots, and the opening scene
     * fills four of them. Those dancers are real members of the baraat, so the
     * crowd gives them places in the formation too -- by writing to the model's
     * own settings and calling the app's own update methods, which keeps the
     * editor sliders showing the truth.
     *
     * The moment the viewer selects one of those models to edit, the baraat lets
     * go of it for the rest of the session and stops moving it around.
     */
    function adoptGuests() {
        const models = (window._G && _G.UMODELS) || [];
        for (let index = 0; index < models.length; index++) {
            const model = models[index];
            if (!model || !model.is_loaded || releasedGuests.has(index)) continue;
            if (guests.some(guest => guest.index === index)) continue;
            const slot = guestSlots.shift();
            if (!slot) return; // Every place is taken; leave the model where it is.
            resizeGuest(model);
            guests.push({ index: index, uid: model.uid, model: model, slot: slot });
        }
    }

    /* One default model (Ackbub) has a skeleton far larger than its mesh, and the
       app sizes models by their mesh, so it towers over everyone. Where the model
       can be measured, nudge scale_gui until it stands the same height as the
       crowd; where the measurement is not credible, leave the app's value alone. */
    function resizeGuest(model) {
        if (!model.origin || !model.settings) return;
        model.origin.updateMatrixWorld(true);
        const bounds = new THREE.Box3().setFromObject(model.origin);
        if (bounds.isEmpty()) return;
        const height = bounds.max.y - bounds.min.y;
        if (!(height > 0.5) || !(model.settings.scale_gui > 0)) return;
        const wanted = model.settings.scale_gui * CONFIG.targetHeight / height;
        if (Math.abs(wanted - model.settings.scale_gui) < 0.02) return;
        model.set_scale(wanted);
    }

    function updateGuests(step) {
        const truck = window.BaraatStage.truck;
        const active = window._G && _G.AINDEX;
        for (let i = guests.length - 1; i >= 0; i--) {
            const guest = guests[i];
            // Selected for editing: hand the model back to the viewer.
            if (active === guest.index || !_G.UMODELS[guest.index]) {
                releasedGuests.add(guest.index);
                guestSlots.push(guest.slot);
                guests.splice(i, 1);
                continue;
            }
            const settings = guest.model.settings;
            const reach = CONFIG.walkSpeed * step;
            settings.x = approach(settings.x, truck.x + guest.slot.dx, reach);
            settings.z = approach(settings.z, guest.slot.dz, reach);
            settings.ry = turnValue(settings.ry, aimAt(settings.x, settings.z), step);
            guest.model.update_pos();
            guest.model.update_rot();
        }
    }

    /* ---------------------------------------------------------------- update */

    function approach(current, target, maxStep) {
        const difference = target - current;
        if (Math.abs(difference) <= maxStep) return target;
        return current + Math.sign(difference) * maxStep;
    }

    /* The yaw that aims a model's local +Z at the truck: face the music. */
    function aimAt(x, z) {
        const truck = window.BaraatStage.truck;
        const dx = truck.x - x, dz = truck.z - z;
        if (Math.abs(dx) + Math.abs(dz) < 0.001) return 0;
        return Math.atan2(dx, dz) + CONFIG.modelForward;
    }

    function turnValue(current, wanted, step) {
        let difference = wanted - current;
        while (difference > Math.PI) difference -= Math.PI * 2;
        while (difference < -Math.PI) difference += Math.PI * 2;
        const maxTurn = CONFIG.turnSpeed * step;
        return current + (Math.abs(difference) <= maxTurn ? difference : Math.sign(difference) * maxTurn);
    }

    function update(delta) {
        if (!Number.isFinite(delta) || delta <= 0) return;
        const step = Math.min(delta, 0.1);
        const truck = window.BaraatStage.truck;
        const reach = CONFIG.walkSpeed * step;

        for (const dancer of dancers) {
            const targetX = truck.x + dancer.slot.dx;
            const targetZ = dancer.slot.dz;
            dancer.holder.position.x = approach(dancer.holder.position.x, targetX, reach);
            dancer.holder.position.z = approach(dancer.holder.position.z, targetZ, reach);
            dancer.holder.rotation.y = turnValue(dancer.holder.rotation.y, wantedFacing(dancer), step);
            if (dancer.mixer) dancer.mixer.update(step);
        }
        adoptGuests();
        updateGuests(step);
    }

    /* ----------------------------------------------------------------- shape */

    // Used by the camera to decide how far back it has to sit.
    function bounds() {
        const truck = window.BaraatStage.truck;
        if (!slots.length) return null;
        let minX = 0, maxX = 0, minZ = truck.z, maxZ = truck.z;
        for (const slot of slots) {
            minX = Math.min(minX, slot.dx); maxX = Math.max(maxX, slot.dx);
            minZ = Math.min(minZ, slot.dz); maxZ = Math.max(maxZ, slot.dz);
        }
        maxX += 1.6; // The truck's nose sticks out ahead of the first row.
        return {
            centerX: truck.x + (minX + maxX) / 2,
            centerZ: (minZ + maxZ) / 2,
            halfX: (maxX - minX) / 2,
            halfZ: (maxZ - minZ) / 2
        };
    }

    function status() {
        return {
            cast: castSize,
            loaded: loadedCount,
            pending: queue.length + inFlight,
            failed: failed.slice(),
            guests: guests.map(guest => guest.uid)
        };
    }

    /* ------------------------------------------------------------ life cycle */

    function start(target) {
        clear();
        scene = target;
        const taken = alreadyOnStage();
        const cast = catalog().filter(model => !taken.has(model.uid));
        castSize = cast.length;
        // Places for the crowd, plus one each for the app's own editor models.
        slots = buildSlots(cast.length + taken.size);
        // The editor models take places nearest the truck, where the opening
        // camera looks; they are the ones a viewer can pick up and edit.
        guestSlots = slots.slice(0, taken.size);
        const crowdSlots = slots.slice(taken.size);

        queue = cast.map((model, index) => ({
            model: model,
            candidates: rankedDances(model, randomizer(seedFrom(model.uid + ':dance'))),
            attempt: 0,
            slot: crowdSlots[index]
        }));
        pump();
    }

    function clear() {
        generation++;
        for (const dancer of dancers) {
            if (dancer.mixer) dancer.mixer.stopAllAction();
            dancer.holder.parent && dancer.holder.parent.remove(dancer.holder);
            disposeRoot(dancer.holder);
        }
        dancers = [];
        slots = [];
        guests = [];
        guestSlots = [];
        releasedGuests = new Set();
        queue = [];
        inFlight = 0;
        loadedCount = 0;
        castSize = 0;
        failed = [];
        scene = null;
    }

    window.BaraatCrowd = Object.freeze({ start, update, clear, bounds, status, CONFIG,
        get dancers() { return dancers; } });
}());
