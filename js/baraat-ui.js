/* The baraat's on-screen controls.
 *
 * Two jobs: say what SPACE and F do, and give a phone -- which has neither --
 * something to tap instead. It also shows how much of the crowd has arrived,
 * because 48 characters take a moment to stream in, and then gets out of the way.
 */
(function () {
    'use strict';

    const BUTTONS = [
        { mode: 'procession', key: 'SPACE', label: 'procession', act: () => window.BaraatStage.toggleProcession() },
        { mode: 'spotlight', key: 'F', label: 'spotlight', act: () => window.BaraatStage.toggleSpotlight() }
    ];

    let hud = null, arriving = null, keys = [];

    function build() {
        if (hud) return;
        hud = document.createElement('div');
        hud.className = 'baraat_hud';
        const row = document.createElement('div');
        row.className = 'baraat_hud_keys';
        keys = BUTTONS.map(button => {
            const element = document.createElement('div');
            element.className = 'baraat_key';
            element.innerHTML = '<b>' + button.key + '</b><span>' + button.label + '</span>';
            element.addEventListener('click', event => {
                event.preventDefault();
                button.act();
                element.blur(); // Otherwise the next SPACE re-clicks this button.
            });
            row.appendChild(element);
            return { element: element, mode: button.mode };
        });
        hud.appendChild(row);
        arriving = document.createElement('div');
        arriving.className = 'baraat_arriving';
        hud.appendChild(arriving);
        document.body.appendChild(hud);
    }

    function show(visible) {
        build();
        hud.classList.toggle('is_visible', !!visible);
    }

    function paint() {
        if (!hud || !hud.classList.contains('is_visible')) return;
        const mode = window.BaraatStage.mode;
        for (const key of keys) key.element.classList.toggle('is_on', key.mode === mode);

        const crowd = window.BaraatCrowd;
        const status = crowd && crowd.status();
        if (!status) return;
        const waiting = status.pending > 0;
        arriving.classList.toggle('is_visible', waiting);
        if (waiting) arriving.textContent = 'BARAAT ARRIVING ' + status.loaded + '/' + status.cast;
    }

    window.BaraatUI = Object.freeze({ show, paint });
}());
