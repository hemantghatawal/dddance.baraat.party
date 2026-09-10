/* Shared state for the baraat scene.
 *
 * The road, the truck and the crowd all need to agree on three things: which way
 * the street runs, where the truck currently is, and what the party is doing right
 * now. Rather than let those modules reach into each other, they all read and write
 * this one small object. Keyboard shortcuts live here too, because they are the
 * thing that changes what the party is doing.
 */
(function () {
    'use strict';

    // The street runs along the world X axis. The truck model's own forward
    // direction is local +X, so travelling towards +X needs no extra rotation.
    const ROAD = Object.freeze({
        halfWidth: 6,     // Scene units from the centre line out to a kerb.
        surfaceY: 0.002,  // Just above y=0, so the road never z-fights the ground.
        heading: 1        // Direction of travel along X.
    });

    const MODES = Object.freeze({
        dance: 'dance',           // Everyone dances around the parked truck.
        procession: 'procession', // The truck drives; the crowd marches after it.
        spotlight: 'spotlight'    // One soloist dances inside a U of onlookers.
    });

    /* How much room the band truck takes up. The crowd needs this to keep its
       formation off the truck, and the truck scales its model to match, so both
       agree without either having to wait for the other to load. */
    const TRUCK = Object.freeze({
        length: 5.4,      // Scene units nose to tail: a band truck beside 2-unit people.
        halfWidth: 1.35,
        laneZ: 0,         // Down the middle of the road, crowd to either side.
        clearance: 0.45   // Extra room around it that nobody may stand in.
    });

    // The truck writes here every frame. The road and the crowd only read it.
    const truck = { x: 0, z: TRUCK.laneZ, speed: 0, moving: false };

    const listeners = [];
    let mode = MODES.dance;
    let ready = false; // True once the opening scene exists and shortcuts should work.

    function announce(detail) {
        for (const listener of listeners) {
            try {
                listener(mode, detail || {});
            } catch (error) {
                console.error('Baraat stage listener failed.', error);
            }
        }
    }

    function setMode(next, detail) {
        if (!MODES[next]) return;
        const changed = next !== mode;
        mode = next;
        if (changed || (detail && detail.force)) announce(detail);
    }

    function toggleProcession() {
        setMode(mode === MODES.procession ? MODES.dance : MODES.procession);
    }

    function toggleSpotlight() {
        // Pressing the key again while already in the spotlight is not a mode
        // change, but it still needs to be announced: it is how the crowd is told
        // to send somebody else out to dance.
        if (mode === MODES.spotlight) announce({ cycleSoloist: true });
        else setMode(MODES.spotlight);
    }

    function reset() {
        mode = MODES.dance;
        ready = false;
        truck.x = truck.speed = 0;
        truck.z = TRUCK.laneZ;
        truck.moving = false;
        announce({ reset: true });
    }

    // A keystroke aimed at the passcode box or any other field is not a shortcut.
    function isTyping(event) {
        const target = event.target;
        if (!target) return false;
        if (target.isContentEditable) return true;
        return ['INPUT', 'TEXTAREA', 'SELECT'].indexOf(target.tagName) !== -1;
    }

    document.addEventListener('keydown', event => {
        if (!ready || event.repeat || isTyping(event)) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.code === 'Space') {
            event.preventDefault(); // Space would otherwise scroll or re-click a focused button.
            toggleProcession();
        } else if (event.code === 'KeyF') {
            toggleSpotlight();
        } else if (event.code === 'KeyC') {
            window.BaraatViews && window.BaraatViews.cycle();
        } else if (event.code === 'Escape' && mode !== MODES.dance) {
            setMode(MODES.dance);
        }
    });

    window.BaraatStage = Object.freeze({
        ROAD,
        TRUCK,
        MODES,
        truck,
        get mode() { return mode; },
        get ready() { return ready; },
        set ready(value) { ready = !!value; },
        setMode,
        toggleProcession,
        toggleSpotlight,
        reset,
        onChange(listener) { listeners.push(listener); }
    });
}());
