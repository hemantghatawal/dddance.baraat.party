/* The baraat's on-screen controls.
 *
 * Three jobs: say what SPACE and F do and give a phone -- which has neither --
 * something to tap instead; show how much of the crowd has arrived, because 48
 * characters take a moment to stream in, and then get out of the way; and list
 * the cameras down the right-hand side.
 */
(function () {
    'use strict';

    const BUTTONS = [
        { mode: 'procession', key: 'SPACE', label: 'procession', act: () => window.BaraatStage.toggleProcession() },
        { mode: 'spotlight', key: 'F', label: 'spotlight', act: () => window.BaraatStage.toggleSpotlight() }
    ];

    let hud = null, arriving = null, keys = [];
    let viewButtons = [];
    let activeName = 'ui_interact_button_active';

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

    /* The fixed cameras go in the app's own right-hand strip, underneath the
       free-camera button, wearing its classes so the column reads as one list. */
    function buildViews() {
        // The app deletes the desktop strip on phones and keeps a mobile one, so
        // take whichever is actually in the page and match its button class.
        const strip = document.querySelector('.controls_buttons, .controls_buttons_mobile');
        const views = window.BaraatViews;
        if (!strip || !views || viewButtons.length) return;
        const mobile = strip.classList.contains('controls_buttons_mobile');
        const buttonClass = mobile ? 'ui ui_interact_mobile_button edit_mode_buttons baraat_view'
                                   : 'ui ui_interact_button edit_mode_buttons baraat_view';
        const activeClass = mobile ? 'ui_interact_mobile_button_active' : 'ui_interact_button_active';
        activeName = activeClass;

        const free = document.getElementById('interact_look') || document.getElementById('interact_camera');
        if (free) {
            // The app's own button already puts dragging into look mode; this
            // makes the same click hand the camera back to you.
            free.addEventListener('click', () => views.select('free'));
            viewButtons.push({ element: free, id: 'free' });
        }
        for (const view of views.VIEWS) {
            if (view.id === 'free') continue;
            const element = document.createElement('div');
            element.className = buttonClass;
            element.title = view.title;
            element.innerHTML = view.label.split('').join('<br>');
            element.addEventListener('click', () => views.select(view.id));
            strip.appendChild(element);
            viewButtons.push({ element: element, id: view.id });
        }
    }

    function show(visible) {
        build();
        buildViews();
        hud.classList.toggle('is_visible', !!visible);
    }

    function paint() {
        if (!hud || !hud.classList.contains('is_visible')) return;
        buildViews(); // The strip may not have existed on the first pass.
        const mode = window.BaraatStage.mode;
        for (const key of keys) key.element.classList.toggle('is_on', key.mode === mode);

        const views = window.BaraatViews;
        if (views) {
            for (const button of viewButtons) {
                button.element.classList.toggle(activeName, button.id === views.current);
            }
        }

        const crowd = window.BaraatCrowd;
        const status = crowd && crowd.status();
        if (!status) return;
        const waiting = status.pending > 0;
        arriving.classList.toggle('is_visible', waiting);
        if (waiting) arriving.textContent = 'BARAAT ARRIVING ' + status.loaded + '/' + status.cast;
    }

    window.BaraatUI = Object.freeze({ show, paint });
}());
