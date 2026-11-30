/* =========================================
   JORDAN OLDTIMERS HOCKEY LEAGUE
   THE END-OF-GAME HORN

   One horn (audio/horn.mp3, made by tools/horn/make_horn.py -- built
   from scratch, so the league owns it) blown when a game goes Final:
     - on the Score Sheet, when the timekeeper taps "Game over — mark
       final" (js/sheet.js). In practice mode it's a test that only that
       screen hears; nothing is saved, so nobody else can.
     - for anyone with that game's "Watch live" panel open on the home
       page or the Schedule (js/app.js), as the game turns Final.

   Once per game per device: blowing it is written down in this browser,
   so a reload, a re-save, or a reopen-and-final-again stays quiet.

   Browsers won't play a sound until the page has been tapped, so the
   sound is switched on by the first tap anywhere on the page (opening a
   Watch live panel counts). If it still can't play, the caller shows a
   "Final!" banner instead. Viewers can turn it off with the 🔊 button on
   the watch-live panel; that choice is remembered on their device.
   ========================================= */

const JohlHorn = (() => {
    const SRC = "audio/horn.mp3?v=1";
    const PREF_KEY = "johl-horn-sound";       // "off" = the viewer turned it off
    const BLOWN_PREFIX = "johl-horn-blown-";  // + game id

    let ctx = null;
    let buffer = null;
    let loading = null;

    function store(get, key, value) {
        try {
            if (get) return localStorage.getItem(key);
            localStorage.setItem(key, value);
        } catch (e) { /* private window / storage blocked: just don't remember */ }
        return null;
    }

    function soundOn() {
        return store(true, PREF_KEY) !== "off";
    }

    function setSoundOn(on) {
        store(false, PREF_KEY, on ? "on" : "off");
        if (on) unlock();
    }

    function load() {
        if (buffer || loading || !ctx) return loading;
        loading = fetch(SRC)
            .then(response => response.arrayBuffer())
            .then(data => new Promise((resolve, reject) => ctx.decodeAudioData(data, resolve, reject)))
            .then(decoded => { buffer = decoded; })
            .catch(error => { console.warn("Horn didn't load:", error); loading = null; });
        return loading;
    }

    // Call from inside a tap or key press: that's the only time a browser
    // lets a page start making sound.
    function unlock() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        try {
            if (!ctx) ctx = new AudioCtx();
            if (ctx.state !== "running") ctx.resume().catch(() => {});
            // A silent blip finishes the job on older iPhones.
            const blip = ctx.createBufferSource();
            blip.buffer = ctx.createBuffer(1, 1, 22050);
            blip.connect(ctx.destination);
            blip.start(0);
        } catch (e) { return; }
        load();
    }

    // Blows the horn. Resolves true if it's playing, false if the browser
    // won't let it (not tapped yet, no sound support) -- show the banner then.
    async function play() {
        if (!ctx || ctx.state !== "running") return false;
        await load();
        if (!buffer || ctx.state !== "running") return false;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = 0.9;
        source.connect(gain).connect(ctx.destination);
        source.start(0);
        return true;
    }

    function alreadyBlown(gameId) {
        return !!store(true, BLOWN_PREFIX + gameId);
    }

    function markBlown(gameId) {
        store(false, BLOWN_PREFIX + gameId, String(Date.now()));
    }

    // The first tap or key press anywhere wakes the sound up, if it's on.
    ["pointerdown", "keydown", "touchend"].forEach(type => {
        document.addEventListener(type, () => { if (soundOn()) unlock(); }, { capture: true, passive: true });
    });

    return { soundOn, setSoundOn, unlock, play, alreadyBlown, markBlown };
})();
