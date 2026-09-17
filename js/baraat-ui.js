/* Everything the viewer touches.
 *
 * Four pieces: the two mode buttons at the top left, the camera rail down the
 * right, a music bar so changing the song is one click rather than a trip
 * through a full-screen list, and a set of icons for the app's own bottom bar.
 *
 * The app's controls are not replaced, only dressed: its buttons keep their ids
 * and their click handlers, so nothing here has to know what they do.
 */
(function () {
    'use strict';

    const ICONS = {
        // Each is a 24x24 stroke drawing, coloured by the button around it.
        free: '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="4.2"/>',
        stage: '<circle cx="12" cy="7" r="3"/><path d="M6.5 20c0-3.6 2.5-6 5.5-6s5.5 2.4 5.5 6"/>',
        crowd: '<circle cx="7" cy="8.5" r="2.4"/><circle cx="17" cy="8.5" r="2.4"/><path d="M2.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5M12.5 19c0-3 2-5 4.5-5s4.5 2 4.5 5"/>',
        front: '<path d="M3 17h18M6 17V9l3-3h6l3 3v8"/><circle cx="8" cy="17.5" r="1.6"/><circle cx="16" cy="17.5" r="1.6"/>',
        pov: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.6"/>',

        prev: '<path d="M18 5v14L8 12l10-7Z"/><path d="M6 5v14"/>',
        next: '<path d="M6 5v14l10-7L6 5Z"/><path d="M18 5v14"/>',
        sound: '<path d="M5 9v6h3.5L13 19V5L8.5 9H5Z"/><path d="M16.5 9.2a4 4 0 0 1 0 5.6"/>',
        muted: '<path d="M5 9v6h3.5L13 19V5L8.5 9H5Z"/><path d="m16.5 9.5 4 5M20.5 9.5l-4 5"/>',
        list: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',

        share: '<circle cx="17.5" cy="5.5" r="2.5"/><circle cx="6.5" cy="12" r="2.5"/><circle cx="17.5" cy="18.5" r="2.5"/><path d="m8.7 10.8 6.6-3.9M8.7 13.2l6.6 3.9"/>',
        vr: '<rect x="2.5" y="7.5" width="19" height="9" rx="3"/><path d="M12 16.5c-.8-2-1.6-2-2.4 0"/>',
        fullscreen: '<path d="M3 8.5V3h5.5M15.5 3H21v5.5M21 15.5V21h-5.5M8.5 21H3v-5.5"/>',
        about: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.9.8-.9 1.4v.5"/><path d="M12 17.2h.01"/>'
    };

    function icon(name) {
        // A missing key would otherwise be drawn as the literal word "undefined".
        const drawing = ICONS[name];
        if (!drawing) return '';
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
            'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + drawing + '</svg>';
    }

    const MODES = [
        { mode: 'procession', key: 'SPACE', label: 'procession', act: () => window.BaraatStage.toggleProcession() },
        { mode: 'spotlight', key: 'F', label: 'spotlight', act: () => window.BaraatStage.toggleSpotlight() }
    ];

    let hud = null, arriving = null, modeKeys = [];
    let rail = null, viewButtons = [];
    let music = null, trackName = null, trackGenre = null, muteButton = null;
    let dressed = false;

    function panel(className) {
        const element = document.createElement('div');
        element.className = className + ' baraat_panel';
        document.body.appendChild(element);
        return element;
    }

    /* Stops a click on our own UI from also reaching the scene behind it, and
       stops the button keeping focus so the next SPACE is not a second click. */
    function onTap(element, act) {
        element.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            act();
            element.blur();
        });
    }

    /* ------------------------------------------------------- what the keys do */

    function buildHud() {
        if (hud) return;
        hud = panel('baraat_hud');
        const row = document.createElement('div');
        row.className = 'baraat_hud_keys';
        modeKeys = MODES.map(entry => {
            const element = document.createElement('div');
            element.className = 'baraat_key baraat_panel';
            element.innerHTML = '<b>' + entry.key + '</b><span>' + entry.label + '</span>';
            onTap(element, entry.act);
            row.appendChild(element);
            return { element: element, mode: entry.mode };
        });
        hud.appendChild(row);
        hud.classList.remove('baraat_panel'); // The chips carry the glass, not the row.
        arriving = document.createElement('div');
        arriving.className = 'baraat_arriving baraat_panel';
        hud.appendChild(arriving);
    }

    /* ------------------------------------------------------------ the cameras */

    function buildRail() {
        const views = window.BaraatViews;
        if (rail || !views) return;
        rail = panel('baraat_rail');
        viewButtons = Array.from(views.VIEWS, view => {
            const element = document.createElement('div');
            element.className = 'baraat_view';
            element.title = view.title;
            element.innerHTML = icon(view.id) + '<span>' + view.label + '</span>';
            onTap(element, () => views.select(view.id));
            rail.appendChild(element);
            return { element: element, id: view.id };
        });

        /* The app still decides whether a drag turns the camera or moves a model.
           Its own look button is hidden but still wired, so clicking it once here
           settles that question for good: dragging always turns the camera. */
        const look = document.getElementById('interact_look') || document.getElementById('interact_camera');
        if (look) look.click();
    }

    /* -------------------------------------------------------------- the music */

    function audio() { return window._G && _G.MYAUDIO; }
    function songs() { return (window._G && _G.SONGS) || []; }

    // "bhanara_mein_naache.mp3" is a filename, not a title.
    function prettyTitle(song) {
        return String(song.name || '').replace(/\.mp3$/i, '').replace(/[_-]+/g, ' ').trim().toUpperCase();
    }

    function step(by) {
        const list = songs();
        const player = audio();
        if (!player || !list.length) return;
        _G.SONG_INDEX = (_G.SONG_INDEX + by + list.length) % list.length;
        player.play();
    }

    function buildMusic() {
        if (music || !audio()) return;
        music = panel('baraat_music');

        const previous = document.createElement('div');
        previous.className = 'baraat_note';
        previous.title = 'Previous track';
        previous.innerHTML = icon('prev');
        onTap(previous, () => step(-1));

        const track = document.createElement('div');
        track.className = 'baraat_track';
        track.title = 'All tracks';
        trackName = document.createElement('div');
        trackName.className = 'baraat_track_name';
        trackGenre = document.createElement('div');
        trackGenre.className = 'baraat_track_genre';
        track.appendChild(trackName);
        track.appendChild(trackGenre);
        // The full list is the app's own panel, opened by its own button.
        onTap(track, () => {
            const list = document.getElementById('ui_music');
            if (list) list.click();
        });

        const forward = document.createElement('div');
        forward.className = 'baraat_note';
        forward.title = 'Next track';
        forward.innerHTML = icon('next');
        onTap(forward, () => step(1));

        muteButton = document.createElement('div');
        muteButton.className = 'baraat_note';
        muteButton.title = 'Mute';
        muteButton.innerHTML = icon('sound');
        // The app's own mute button knows how to fade and restore the volume,
        // so this presses that rather than reaching for the volume itself.
        onTap(muteButton, () => {
            const original = document.querySelector('.mute_button');
            if (original) original.click();
        });

        music.appendChild(previous);
        music.appendChild(track);
        music.appendChild(forward);
        music.appendChild(muteButton);
    }

    /* ------------------------------------------------ the app's own bottom bar */

    function dressBottomBar() {
        if (dressed) return;
        const buttons = { ui_share: 'share', ui_music: 'list', ui_vr: 'vr', ui_fullscreen: 'fullscreen', ui_about: 'about' };
        let found = 0;
        for (const id in buttons) {
            const element = document.getElementById(id);
            if (!element) continue;
            // The element is kept, so whatever the app bound to it still works;
            // only the dated jpeg inside it is replaced.
            element.innerHTML = icon(buttons[id]);
            found++;
        }
        if (found) dressed = true;
    }

    /* ---------------------------------------------------------------- showing */

    function build() {
        buildHud();
        buildRail();
        buildMusic();
        dressBottomBar();
    }

    function show(visible) {
        build();
        for (const element of [hud, rail, music]) {
            if (element) element.classList.toggle('is_visible', !!visible);
        }
    }

    function paint() {
        if (!hud || !hud.classList.contains('is_visible')) return;
        build(); // Anything that was not in the page on the first pass.

        const stage = window.BaraatStage;
        for (const key of modeKeys) key.element.classList.toggle('is_on', key.mode === stage.mode);

        const views = window.BaraatViews;
        if (views) {
            for (const button of viewButtons) {
                button.element.classList.toggle('is_on', button.id === views.current);
            }
        }

        const player = audio();
        const song = songs()[(window._G && _G.SONG_INDEX) || 0];
        if (song && trackName) {
            const title = prettyTitle(song);
            if (trackName.textContent !== title) trackName.textContent = title;
            const genre = String(song.genre || '').toUpperCase();
            if (trackGenre.textContent !== genre) trackGenre.textContent = genre;
        }
        if (player && muteButton) {
            const muted = !!player.muted;
            if (muteButton.classList.contains('is_muted') !== muted) {
                muteButton.classList.toggle('is_muted', muted);
                muteButton.innerHTML = icon(muted ? 'muted' : 'sound');
            }
        }

        const crowd = window.BaraatCrowd;
        const status = crowd && crowd.status();
        if (!status || !arriving) return;
        const waiting = status.pending > 0;
        arriving.classList.toggle('is_visible', waiting);
        if (waiting) arriving.textContent = 'BARAAT ARRIVING ' + status.loaded + '/' + status.cast;
    }

    window.BaraatUI = Object.freeze({ show, paint, icon });
}());
