/* =========================================
   JORDAN OLDTIMERS HOCKEY LEAGUE
   Rendering logic — reads from js/data.js
   (TEAMS, PLAYERS, SCHEDULE)
   ========================================= */


/* =========================================
   HELPERS
   ========================================= */

function getTeam(code) {
    return TEAMS.find(team => team.code === code);
}

// Position is stored as free text ("Goalie" / "Skater" from the admin
// player-edit dropdown, though some older records used the single letter
// "G"). Every goalie check in the site should go through this helper so
// they all agree, no matter which of those a given record has.
function isGoaliePosition(position) {
    if (!position) return false;
    const p = String(position).trim().toLowerCase();
    return p === "goalie" || p === "g";
}

// Parses a game-clock reading into total seconds. Returns null for
// anything blank or unreadable. Used to figure out which goalie was in
// net for a given goal (see GOALIE STATS below).
//
// Deliberately forgiving about how the time was typed, because a phone's
// number pad has no colon key: "9:48", "9.48", "9,48", "9 48", "948" and
// ":36" are all read as a clock time. A bare one- or two-digit number
// ("36") is NOT, since it could mean either 0:36 or 36:00.
function parseClockToSeconds(value) {
    if (value == null) return null;
    const text = String(value).trim();
    if (!text) return null;

    let match = text.match(/^(\d{0,2})\s*[:.,; ]\s*([0-5]\d)$/);
    if (!match) match = text.match(/^(\d{1,2})([0-5]\d)$/);
    if (!match) return null;

    return parseInt(match[1] || "0", 10) * 60 + parseInt(match[2], 10);
}

// Tidies a typed clock time into the standard "M:SS" form for saving
// ("1647" / "16,47" -> "16:47"). Blank comes back as null; anything that
// can't be read as a time is handed back as typed, so nothing is lost.
function normalizeClockText(value) {
    if (value == null) return null;
    const text = String(value).trim();
    if (!text) return null;
    const seconds = parseClockToSeconds(text);
    return seconds == null ? text : formatSecondsAsClock(seconds);
}

// Formats a duration in seconds (e.g. a goalie's ice time in a game) as
// "M:SS" for display.
function formatSecondsAsClock(totalSeconds) {
    const secs = Math.round(totalSeconds || 0);
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
}


/* =========================================
   PENALTY INFRACTION TYPES
   Shared standard infraction list for the penalty-entry dropdowns in
   Admin's Enter Game Results and the Live Game screen, so every game
   sheet records infractions consistently for tracking/reporting instead
   of free-typed text that varies game to game. The stored value in
   game_penalties.infraction is always the full name (e.g. "Tripping"),
   never the short code, so existing records and reports keep reading
   normally; "Other" falls back to a free-text field for anything not on
   the list.
   ========================================= */

// In alphabetical order, the way the timekeeper looks one up.
const INFRACTION_TYPES = [
    { code: "BM", name: "Bench Minor (e.g., Too Many Men)" },
    { code: "BUTT", name: "Butt-Ending" },
    { code: "CHG", name: "Charging" },
    { code: "CFB", name: "Checking from Behind" },
    { code: "CC/CROSS", name: "Cross-Checking" },
    { code: "DG/DELAY", name: "Delay of Game" },
    { code: "FI/FGT", name: "Fighting" },
    { code: "HC", name: "Head Contact" },
    { code: "HS/HISTK", name: "High-Sticking" },
    { code: "HKG/HO", name: "Hooking / Holding" },
    { code: "INT", name: "Interference" },
    { code: "RO", name: "Roughing" },
    { code: "SLAP", name: "Slap Shot" }, // JOHL league rule: slap shots are a penalty
    { code: "SL", name: "Slashing" },
    { code: "SP", name: "Spearing" },
    { code: "TR", name: "Tripping" },
    { code: "USC/ABS", name: "Unsportsmanlike Conduct / Abuse of Officials" }
];

function isKnownInfraction(name) {
    if (!name) return false;
    return INFRACTION_TYPES.some(t => t.name === name);
}

// Builds the <option> list for an infraction <select>, with an "Other"
// entry at the end for anything not on the standard list. selectedValue
// pre-selects a matching option, or "__other__" if it's a non-empty value
// that isn't one of the standard names (e.g. an older free-typed record).
function infractionOptionsHtml(selectedValue) {
    const known = isKnownInfraction(selectedValue);
    const options = [`<option value="">—</option>`]
        .concat(INFRACTION_TYPES.map(t =>
            `<option value="${t.name}" ${selectedValue === t.name ? "selected" : ""}>${t.code} — ${t.name}</option>`
        ))
        .concat([`<option value="__other__" ${selectedValue && !known ? "selected" : ""}>Other…</option>`]);
    return options.join("");
}

function teamName(code) {
    if (code === "TBD") return "TBD";
    const team = getTeam(code);
    return team ? team.name : code;
}

function teamBadge(code) {
    if (code === "TBD") {
        return `<div class="team-badge" style="background:#97a3ac;">TBD</div>`;
    }
    const team = getTeam(code);
    if (!team) return "";

    // Try the team logo image first; if it fails to load (missing file,
    // wrong path, etc.) fall back to the colored initials circle so the
    // page never shows a broken image icon.
    const fallback = `this.outerHTML = '<div class=&quot;team-badge ${team.class}&quot;>${team.code}</div>';`;

    return `
        <div class="team-badge-logo">
            <img
                src="${team.logo}"
                alt="${team.name} logo"
                onerror="${fallback}"
            >
        </div>
    `;
}

// Today's date as YYYY-MM-DD in local time (matches SCHEDULE date format)
function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

// "18:30" (24-hour) -> "6:30 PM". Returns "" for empty/missing input.
function formatTime12h(time) {
    if (!time) return "";
    const [hStr, mStr] = time.split(":");
    let hours = parseInt(hStr, 10);
    const minutes = mStr || "00";
    const suffix = hours >= 12 ? "PM" : "AM";
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${hours}:${minutes} ${suffix}`;
}

function formatDateISO(iso) {
    // iso = "YYYY-MM-DD" -> parse as local date, not UTC
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    return date.toLocaleDateString("en-CA", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric"
    });
}

// Group flat SCHEDULE array into ordered list of { date, entries: [...] }
function groupScheduleByDate(entries) {
    const order = [];
    const map = new Map();

    entries.forEach(entry => {
        if (!map.has(entry.date)) {
            map.set(entry.date, []);
            order.push(entry.date);
        }
        map.get(entry.date).push(entry);
    });

    return order.map(date => ({ date, entries: map.get(date) }));
}


/* =========================================
   HOME PAGE — NEXT GAME DAY
   ========================================= */

// Is there a game day on today's date?
function todayGameDay() {
    const today = todayISO();
    const games = SCHEDULE.filter(entry => !entry.noGames && entry.date === today);
    return games.length ? games : null;
}

// The game day the home page leads with. On a game day that's today's
// games, all day long -- before, during and after the puck drops -- and
// nothing else. The rest of the week it's the last game day's results.
function getLatestPlayedDay() {
    const today = todayISO();

    const gameDay = todayGameDay();
    if (gameDay) return gameDay;

    const playedDates = SCHEDULE
        .filter(entry => !entry.noGames && entry.date <= today && (entry.status === "live" || entry.status === "final"))
        .map(entry => entry.date);

    if (playedDates.length === 0) {
        return null;
    }

    const lastDate = playedDates.sort()[playedDates.length - 1];

    return SCHEDULE.filter(
        entry => !entry.noGames && entry.date === lastDate
    );
}

// The next game day still to come -- not counting one that's already
// under way and showing up top.
function getNextGameDay() {
    const today = todayISO();
    const played = getLatestPlayedDay();
    const playedDate = played ? played[0].date : null;

    const upcomingDates = SCHEDULE
        .filter(entry => !entry.noGames && entry.date >= today && entry.date !== playedDate)
        .map(entry => entry.date);

    if (upcomingDates.length === 0) {
        return null;
    }

    const nextDate = upcomingDates.sort()[0];

    return SCHEDULE.filter(
        entry => !entry.noGames && entry.date === nextDate
    );
}

// One game day's box on the home page: the date, then a line per game.
// A game that's live or final shows its score and a "Watch live" /
// "Recap" link that opens its details right there.
function homeGameDayHtml(games) {
    return `
        <div class="next-game-day">

            <div class="next-game-date">
                <h3>${formatDateISO(games[0].date)}</h3>
            </div>

            <div class="homepage-games">
                ${games.map(game => {
                    const isLive = game.status === "live";
                    const isFinal = game.status === "final";
                    const hasScore = isLive || isFinal;
                    const isOpen = hasScore && GAME_DETAIL_OPEN.home.has(String(game.id));

                    return `
                    <div class="homepage-game ${isLive ? "is-live" : ""} ${isOpen ? "is-open" : ""}">
                        <div class="homepage-game-time">
                            ${isLive ? `<span class="live-badge">Live</span>` : isFinal ? `<span class="homepage-time-text">${formatTime12h(game.time)}</span><span class="homepage-final-tag">Final</span>` : formatTime12h(game.time)}
                            ${hasScore ? `
                                <button type="button" class="homepage-detail-link" id="home-detail-link-${game.id}"
                                    aria-expanded="${isOpen ? "true" : "false"}" aria-controls="home-detail-${game.id}"
                                    onclick="toggleHomeGameDetail(${game.id})">${homeDetailLinkLabel(game, isOpen)}</button>
                            ` : ""}
                        </div>

                        <a class="homepage-team" href="teams.html?team=${game.away}" title="View ${teamName(game.away)}">
                            ${teamBadge(game.away)}
                            <span>${teamName(game.away)}</span>
                            ${hasScore ? `<span class="homepage-score">${game.awayScore ?? 0}</span>` : ""}
                        </a>

                        <div class="homepage-vs ${isFinal ? "is-final" : ""}">${isFinal ? "Final" : "vs."}</div>

                        <a class="homepage-team" href="teams.html?team=${game.home}" title="View ${teamName(game.home)}">
                            ${teamBadge(game.home)}
                            <span>${teamName(game.home)}</span>
                            ${hasScore ? `<span class="homepage-score">${game.homeScore ?? 0}</span>` : ""}
                        </a>
                    </div>
                    ${hasScore ? `<div class="homepage-game-detail" id="home-detail-${game.id}" ${isOpen ? "" : "hidden"}>${isOpen ? gameDetailCachedHtml(game.id) : ""}</div>` : ""}
                `;
                }).join("")}
            </div>

        </div>
    `;
}

// The top of the home page: the latest game day's games (tap one for
// its details), with that night's Rinkside Report just above them.
function renderLatestResults() {
    const section = document.getElementById("home-results");
    const element = document.getElementById("last-game");
    if (!section || !element) return;

    const games = getLatestPlayedDay();

    if (!games || games.length === 0) {
        section.hidden = true;
        element.innerHTML = "";
        renderHomeRecap(null);
        return;
    }

    // Game day: today's games only. Last week's results and their
    // Rinkside Report stay off the page until tomorrow.
    const tonight = games[0].date === todayISO();
    const allFinal = games.every(game => game.status === "final");

    document.getElementById("home-results-eyebrow").textContent = tonight ? "GAME DAY" : "LAST GAME DAY";
    document.getElementById("home-results-title").textContent =
        tonight ? (allFinal ? "Tonight's Results" : "Today's Games") : "Latest Results";

    element.innerHTML = homeGameDayHtml(games);
    section.hidden = false;

    renderHomeRecap(tonight ? null : games[0].date);
}

function renderNextGame() {
    renderLatestResults();

    const element = document.getElementById("next-game");
    if (!element) return;

    // On a game day the home page shows that day's games and nothing
    // else, so the "Next Game Day" box steps aside until tomorrow.
    const nextSection = document.getElementById("home-next");
    if (nextSection) nextSection.hidden = !!todayGameDay();

    const games = getNextGameDay();

    if (!games || games.length === 0) {
        element.innerHTML = `
            <div class="info-banner">
                <strong>That's a wrap.</strong>
                No more games left on the 2026-27 schedule.
                Check the <a href="schedule.html">full schedule</a> for final results.
            </div>
        `;
    } else {
        element.innerHTML = homeGameDayHtml(games);
    }

    // The boxes are redrawn every time a score changes, so anything that
    // was open is brought up to date rather than closed.
    refreshOpenGameDetails("home");
}


/* =========================================
   GAME DETAIL PANELS — WATCH LIVE / RECAP (home page and Schedule)

   A game that's under way or finished can be opened up to show what
   happened in it: who's in net, who scored, who took a penalty.
     - Home page: the "Watch live" / "Recap" link beside a game's time
       in the Latest Results / Next Game Day boxes.
     - Schedule: tapping a live or finished game.
   Both draw the same thing (renderScheduleGameDetail) and share the code
   below; only where the panel sits on the page differs.

   A live game's panel keeps itself current: it's re-read whenever the
   page redraws (every goal changes the game's score, which redraws it)
   and every GAME_DETAIL_POLL_MS besides, which is what picks up
   penalties and goalie changes. A finished game is read once and kept.
   ========================================= */

const GAME_DETAIL_OPEN = { home: new Set(), schedule: new Set() }; // ids of the games whose panel is open
const GAME_DETAIL_HTML = {};   // game id -> { html, status }: the last drawn panel
const GAME_DETAIL_POLL_MS = 15000;
let gameDetailTimer = null;

function gameDetailCachedHtml(gameId) {
    const cached = GAME_DETAIL_HTML[gameId];
    return cached ? cached.html : "";
}

// Does this game's panel need reading (again)? Always for a live game;
// for a finished one only if it hasn't been read since it went final.
function gameDetailIsStale(game) {
    const cached = GAME_DETAIL_HTML[game.id];
    return !cached || cached.status !== game.status || game.status === "live";
}

function homeDetailLinkLabel(game, isOpen) {
    if (isOpen) return "Hide ▴";
    return game.status === "live" ? "Watch live ▾" : "Recap ▾";
}

function scheduleDetailHintLabel(game, isOpen) {
    if (isOpen) return "Hide ▴";
    return game.status === "live" ? "Tap to watch live ▾" : "Tap for game details ▾";
}

// Opens or closes a panel where it sits on its page.
function setGameDetailOpen(where, game, open) {
    if (where === "home") {
        const panel = document.getElementById(`home-detail-${game.id}`);
        const link = document.getElementById(`home-detail-link-${game.id}`);
        if (panel) panel.hidden = !open;
        if (link) {
            link.textContent = homeDetailLinkLabel(game, open);
            link.setAttribute("aria-expanded", open ? "true" : "false");
        }
        return;
    }

    const wrapper = document.getElementById(`schedule-wrapper-${game.id}`);
    if (!wrapper) return;
    wrapper.classList.toggle("open", open);
    const hint = wrapper.querySelector(".schedule-expand-chevron");
    if (hint) hint.textContent = scheduleDetailHintLabel(game, open);
}

function toggleGameDetail(where, gameId) {
    const key = String(gameId);
    const game = SCHEDULE.find(g => String(g.id) === key);
    const panel = document.getElementById(`${where}-detail-${gameId}`);
    if (!game || !panel) return;

    const open = !GAME_DETAIL_OPEN[where].has(key);
    if (open) GAME_DETAIL_OPEN[where].add(key);
    else GAME_DETAIL_OPEN[where].delete(key);

    setGameDetailOpen(where, game, open);

    if (open) {
        panel.innerHTML = gameDetailCachedHtml(gameId) || `<p class="schedule-detail-loading">Loading game details…</p>`;
        if (gameDetailIsStale(game)) loadGameDetail(gameId);
    }

    updateGameDetailPolling();
}

function toggleHomeGameDetail(gameId) {
    toggleGameDetail("home", gameId);
}

function toggleScheduleGameDetail(gameId) {
    toggleGameDetail("schedule", gameId);
}

// The open panel(s) for a game on whichever page this is.
function openGameDetailPanels(gameId) {
    return Object.keys(GAME_DETAIL_OPEN)
        .filter(where => GAME_DETAIL_OPEN[where].has(String(gameId)))
        .map(where => document.getElementById(`${where}-detail-${gameId}`))
        .filter(Boolean)
        .concat([...document.querySelectorAll(`tr.standings-game-detail:not([hidden]) [data-game-detail="${gameId}"]`)]);
}

// Reads one game's goals, goalies and penalties and (re)draws its panel.
async function loadGameDetail(gameId) {
    const key = String(gameId);
    const game = SCHEDULE.find(g => String(g.id) === key);
    if (!game) return;

    const [{ data: goals, error: goalsError }, { data: periods, error: periodsError }, { data: penalties, error: penaltiesError }] = await Promise.all([
        supabaseClient.from("game_goals").select("*").eq("game_id", gameId),
        supabaseClient.from("game_goalie_periods").select("*").eq("game_id", gameId),
        supabaseClient.from("game_penalties").select("*").eq("game_id", gameId)
    ]);

    if (goalsError || periodsError || penaltiesError) {
        console.error("Error loading game detail:", goalsError || periodsError || penaltiesError);
        // Keep whatever's showing; only say so if there's nothing yet.
        if (!GAME_DETAIL_HTML[gameId]) {
            openGameDetailPanels(gameId).forEach(panel => {
                panel.innerHTML = `<p class="schedule-detail-empty">Couldn't load game details right now.</p>`;
            });
        }
        return;
    }

    // The game as it is now -- it may have gone final while this loaded.
    const current = SCHEDULE.find(g => String(g.id) === key) || game;
    const html = gameHornBarHtml(current) +
        renderScheduleGameDetail(current, goals || [], periods || [], penalties || [], { live: current.status === "live" });

    GAME_DETAIL_HTML[gameId] = { html, status: current.status };
    openGameDetailPanels(gameId).forEach(panel => {
        if (panel.innerHTML !== html) panel.innerHTML = html;
    });
}

// After a page redraws: forget panels for games no longer on it and
// re-read the open ones that need it.
function refreshOpenGameDetails(where) {
    GAME_DETAIL_OPEN[where].forEach(key => {
        const game = SCHEDULE.find(g => String(g.id) === key);
        if (!game || !document.getElementById(`${where}-detail-${key}`)) {
            GAME_DETAIL_OPEN[where].delete(key);
        } else if (gameDetailIsStale(game)) {
            loadGameDetail(key);
        }
    });
    updateGameDetailPolling();
}

// Runs the timer only while a live game's panel is open.
function updateGameDetailPolling() {
    const liveOpen = () => [...GAME_DETAIL_OPEN.home, ...GAME_DETAIL_OPEN.schedule].filter(key => {
        const game = SCHEDULE.find(g => String(g.id) === key);
        return game && game.status === "live";
    });

    const watching = liveOpen().length > 0;

    if (watching && !gameDetailTimer) {
        gameDetailTimer = setInterval(() => {
            if (document.hidden) return;
            [...new Set(liveOpen())].forEach(loadGameDetail);
        }, GAME_DETAIL_POLL_MS);
    } else if (!watching && gameDetailTimer) {
        clearInterval(gameDetailTimer);
        gameDetailTimer = null;
    }
}


/* =========================================
   THE HORN ON A WATCH-LIVE PANEL (see js/horn.js)

   A live game's panel has a 🔊 button to turn the horn on or off. When
   a game whose panel is open goes from live to Final, the horn sounds
   once (never again for that game on this device). If the browser won't
   let it play, or the sound is off, a "Final!" banner shows instead.
   Pages without js/horn.js just skip all of this.
   ========================================= */

const GAME_HORN_STATUS = {};  // game id -> the status last seen, to spot live -> final
const GAME_HORN_BANNER = {};  // game id -> true once a "Final!" banner should show

function gameHornReady() {
    return typeof JohlHorn !== "undefined";
}

function gameHornToggleLabel() {
    return JohlHorn.soundOn() ? "🔊 Horn on" : "🔇 Horn off";
}

function gameHornBarHtml(game) {
    if (!gameHornReady()) return "";
    if (game.status === "live") {
        const on = JohlHorn.soundOn();
        return `
            <div class="game-horn-bar">
                <button type="button" class="game-horn-toggle ${on ? "is-on" : ""}" data-horn-toggle
                    aria-pressed="${on ? "true" : "false"}" onclick="toggleGameHornSound()">${gameHornToggleLabel()}</button>
                <span class="game-horn-note">${on ? "The horn sounds when this game goes Final." : "Turn it on to hear the horn when this game goes Final."}</span>
            </div>
        `;
    }
    if (game.status === "final" && GAME_HORN_BANNER[game.id]) {
        return `
            <div class="game-horn-banner" role="status">
                <span class="game-horn-banner-title">📣 Final!</span>
                <span class="game-horn-banner-score">${teamName(game.away)} ${game.awayScore ?? 0} – ${teamName(game.home)} ${game.homeScore ?? 0}</span>
            </div>
        `;
    }
    return "";
}

// The 🔊 button. The tap itself is what lets the browser play the horn later.
function toggleGameHornSound() {
    if (!gameHornReady()) return;
    JohlHorn.setSoundOn(!JohlHorn.soundOn());
    const on = JohlHorn.soundOn();
    document.querySelectorAll("[data-horn-toggle]").forEach(button => {
        button.textContent = gameHornToggleLabel();
        button.classList.toggle("is-on", on);
        button.setAttribute("aria-pressed", on ? "true" : "false");
        const note = button.parentElement && button.parentElement.querySelector(".game-horn-note");
        if (note) note.textContent = on ? "The horn sounds when this game goes Final." : "Turn it on to hear the horn when this game goes Final.";
    });
}

// Run every time the schedule is re-read (a live update). Only a change
// seen happen while this page is open counts, so reloading the page on a
// finished game never sets it off.
function checkGameHorns() {
    if (!gameHornReady()) return;
    const watching = new Set([...GAME_DETAIL_OPEN.home, ...GAME_DETAIL_OPEN.schedule]);
    SCHEDULE.forEach(game => {
        const key = String(game.id);
        const before = GAME_HORN_STATUS[key];
        GAME_HORN_STATUS[key] = game.status;
        if (before !== "live" || game.status !== "final" || !watching.has(key)) return;
        if (JohlHorn.alreadyBlown(key)) return;
        JohlHorn.markBlown(key);
        const tryPlay = JohlHorn.soundOn() ? JohlHorn.play() : Promise.resolve(false);
        tryPlay.then(played => {
            if (played) return;
            GAME_HORN_BANNER[game.id] = true;
            if (GAME_DETAIL_HTML[game.id]) GAME_DETAIL_HTML[game.id].status = null;  // redraw with the banner
            loadGameDetail(game.id);
        });
    });
}


/* =========================================
   TEAMS PAGE (teams.html) -- an accordion per team: record up top,
   click to expand the full roster (with stats) and the team's sponsor
   blurb. Supports ?team=CODE (from the homepage's "Up Next" box) to
   land pre-expanded and scrolled to that team.
   ========================================= */

function skaterStatsForPlayer(stats, playerId) {
    const s = stats && stats[playerId];
    if (!s) return { gp: 0, goals: 0, assists: 0, points: 0 };
    return { gp: s.games.size, goals: s.goals, assists: s.assists, points: s.goals + s.assists };
}

function goalieStatsForPlayer(stats, playerId) {
    const s = stats && stats[playerId];
    if (!s) return { gp: 0, periodsPlayed: 0, minutesPlayed: 0, ga: 0, gaa: 0 };
    return {
        gp: s.games.size,
        periodsPlayed: s.periodsPlayed.size,
        minutesPlayed: s.secondsPlayed / 60,
        ga: s.ga,
        gaa: computeGaa(s.gaTimed, s.secondsPlayed)
    };
}

// A player's nickname, if he has one, shown after his name in quotes:
// Smith, Bob "Boomer". Escaped, since admins type it in.
function playerNicknameHtml(player) {
    if (!player || !player.nickname) return "";
    const safe = String(player.nickname).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    return ` <span class="player-nickname">&ldquo;${safe}&rdquo;</span>`;
}

function rosterRowHtml(player, cells) {
    return `
        <tr class="clickable-row" onclick="window.location.href='players.html?player=${player.id}'">
            <td>${player.number != null ? "#" + player.number : "—"}</td>
            <td><strong>${player.last}, ${player.first}</strong>${playerNicknameHtml(player)}</td>
            ${cells}
        </tr>
    `;
}

async function renderTeamsPage() {
    const container = document.getElementById("teams-accordion");
    if (!container) return;

    const [skaterStats, goalieStats] = await Promise.all([
        computeSkaterStats(),
        computeGoalieStats()
    ]);

    const standingsByCode = {};
    computeStandings().forEach(s => { standingsByCode[s.code] = s; });

    container.innerHTML = TEAMS.map(team => {
        const record = standingsByCode[team.code];
        const recordLabel = record && record.gp > 0
            ? `${record.w}-${record.l}-${record.otl}${record.t ? "-" + record.t : ""} &nbsp;·&nbsp; <strong>${record.pts} PTS</strong>`
            : "No games played yet";

        const roster = PLAYERS.filter(p => p.team === team.code);
        const skaters = roster
            .filter(p => !isGoaliePosition(p.position))
            .map(p => ({ player: p, stats: skaterStatsForPlayer(skaterStats, p.id) }))
            .sort((a, b) => {
                if (b.stats.points !== a.stats.points) return b.stats.points - a.stats.points;
                if (a.player.number != null && b.player.number != null) return a.player.number - b.player.number;
                return a.player.last.localeCompare(b.player.last);
            });
        const goalies = roster
            .filter(p => isGoaliePosition(p.position))
            .map(p => ({ player: p, stats: goalieStatsForPlayer(goalieStats, p.id) }))
            .sort((a, b) => a.player.last.localeCompare(b.player.last));

        const sponsors = SPONSORS.filter(s => s.team === team.code);

        return `
            <div class="team-accordion-item" data-team="${team.code}">
                <button type="button" class="team-accordion-header">
                    <div class="team-accordion-info">
                        ${teamBadge(team.code)}
                        <div>
                            <h3>${team.name}</h3>
                            <p class="team-accordion-record">${recordLabel}</p>
                        </div>
                    </div>
                    <span class="team-accordion-chevron">▾</span>
                </button>

                <div class="team-accordion-body">

                    <h4>Skaters</h4>
                    ${skaters.length ? `
                        <div class="table-wrapper">
                            <table class="standings-table roster-mini-table">
                                <thead>
                                    <tr><th>#</th><th>Player</th><th>GP</th><th>G</th><th>A</th><th>PTS</th></tr>
                                </thead>
                                <tbody>
                                    ${skaters.map(row => rosterRowHtml(row.player, `
                                        <td>${row.stats.gp}</td>
                                        <td>${row.stats.goals}</td>
                                        <td>${row.stats.assists}</td>
                                        <td><strong>${row.stats.points}</strong></td>
                                    `)).join("")}
                                </tbody>
                            </table>
                        </div>
                    ` : `<p class="roster-empty">No skaters on this roster yet.</p>`}

                    ${goalies.length ? `
                        <h4>Goalies</h4>
                        <div class="table-wrapper">
                            <table class="standings-table roster-mini-table">
                                <thead>
                                    <tr><th>#</th><th>Player</th><th>GP</th><th>GA</th><th>GAA</th></tr>
                                </thead>
                                <tbody>
                                    ${goalies.map(row => rosterRowHtml(row.player, `
                                        <td>${row.stats.gp}</td>
                                        <td>${row.stats.ga}</td>
                                        <td><strong>${row.stats.gaa.toFixed(2)}</strong></td>
                                    `)).join("")}
                                </tbody>
                            </table>
                        </div>
                    ` : ""}

                    ${sponsors.length ? `
                        <div class="team-accordion-sponsors">
                            <p class="team-accordion-sponsors-label">Proud sponsor${sponsors.length > 1 ? "s" : ""}</p>
                            ${sponsors.map(sponsor => `
                                <div class="sponsor-blurb-mini">
                                    ${sponsor.url
                                        ? `<a href="${sponsor.url}" target="_blank" rel="noopener"><strong>${sponsor.name}</strong></a>`
                                        : `<strong>${sponsor.name}</strong>`}
                                    ${sponsor.blurb ? `<p>${sponsor.blurb}</p>` : ""}
                                </div>
                            `).join("")}
                        </div>
                    ` : ""}

                </div>
            </div>
        `;
    }).join("");

    setupTeamsAccordion();
}

function setupTeamsAccordion() {
    document.querySelectorAll(".team-accordion-header").forEach(header => {
        header.addEventListener("click", () => {
            header.closest(".team-accordion-item").classList.toggle("open");
        });
    });

    const focusTeam = new URLSearchParams(window.location.search).get("team");
    if (!focusTeam) return;

    const item = document.querySelector(`.team-accordion-item[data-team="${focusTeam}"]`);
    if (!item) return;

    item.classList.add("open");
    item.scrollIntoView({ behavior: "smooth", block: "start" });
}


/* =========================================
   SCHEDULE (schedule.html)
   ========================================= */

// Whether the "Game Results" section (earlier games, filed away) is open. Kept here so it stays as it was left when a score
// changes and the page redraws.
let scheduleResultsOpen = false;

function scheduleGameHtml(game) {
    const isTbd = game.home === "TBD" || game.away === "TBD";
    const isLive = game.status === "live";
    const isFinal = game.status === "final";
    const hasDetail = isLive || isFinal;
    const isOpen = hasDetail && GAME_DETAIL_OPEN.schedule.has(String(game.id));

    let scoreHtml;
    if (isTbd) {
        scoreHtml = "TBD";
    } else if (isLive) {
        scoreHtml = `<span class="live-badge">Live</span><div>${game.awayScore ?? 0} – ${game.homeScore ?? 0}</div>`;
    } else if (isFinal) {
        scoreHtml = `<div class="schedule-score-final">${game.awayScore ?? 0} – ${game.homeScore ?? 0}</div><div class="schedule-final-tag">Final${game.wentOT ? " (OT)" : ""}</div>`;
    } else {
        scoreHtml = "GAME " + game.gameNo;
    }

    return `
        <div class="schedule-game-wrapper ${isOpen ? "open" : ""}" id="schedule-wrapper-${game.id}">
            <div class="schedule-game ${isTbd ? "is-tbd" : ""} ${isLive ? "is-live" : ""} ${hasDetail ? "is-clickable" : ""}"
                ${hasDetail ? `onclick="toggleScheduleGameDetail(${game.id})"` : ""}>

                <div class="schedule-time">
                    ${formatTime12h(game.time)}
                </div>

                <div>
                    <div class="schedule-matchup">
                        <div class="schedule-team">
                            ${teamBadge(game.away)}
                            <span>${teamName(game.away)}</span>
                        </div>
                        <span class="at-symbol">vs.</span>
                        <div class="schedule-team">
                            ${teamBadge(game.home)}
                            <span>${teamName(game.home)}</span>
                        </div>
                        ${game.note ? `<span class="note-tag">${game.note}</span>` : ""}
                    </div>
                    ${game.location && game.location !== "Jordan Arena" ? `<div class="schedule-location">${game.location}</div>` : ""}
                    ${hasDetail ? `<div class="schedule-expand-chevron ${isLive ? "is-live" : ""}">${scheduleDetailHintLabel(game, isOpen)}</div>` : ""}
                </div>

                <div class="schedule-score">
                    ${scoreHtml}
                </div>

            </div>
            ${hasDetail ? `<div class="schedule-game-detail" id="schedule-detail-${game.id}">${isOpen ? gameDetailCachedHtml(game.id) : ""}</div>` : ""}
        </div>
    `;
}

function scheduleDayHtml(group) {
    const dateLabel = formatDateISO(group.date);
    const byeEntry = group.entries.find(e => e.noGames);

    if (byeEntry) {
        return `
            <div class="schedule-day">
                <div class="schedule-date">${dateLabel}</div>
                <div class="schedule-bye">No games — ${byeEntry.note}</div>
            </div>
        `;
    }

    return `
        <div class="schedule-day">
            <div class="schedule-date">${dateLabel}</div>
            ${group.entries.map(scheduleGameHtml).join("")}
        </div>
    `;
}

function renderSchedule(filter = "ALL") {
    const element = document.getElementById("schedule-list");
    if (!element) return;

    let entries = SCHEDULE;

    if (filter !== "ALL") {
        entries = entries.filter(entry =>
            entry.noGames ||
            entry.home === filter ||
            entry.away === filter
        );
    }

    const groups = groupScheduleByDate(entries);

    if (groups.length === 0) {
        element.innerHTML = `<p>No games scheduled.</p>`;
        return;
    }

    // Games already played are filed under a closed "Game Results" bar,
    // except the most recent game day: last week's games stay in view
    // until the next game day comes round, and then join the rest so
    // that night's games are at the top of the page.
    const today = todayISO();
    const gameDates = SCHEDULE.filter(entry => !entry.noGames).map(entry => entry.date);
    const isGameDay = gameDates.includes(today);
    const lastPlayed = gameDates.filter(date => date < today).sort().pop() || null;
    const cutoff = isGameDay ? today : lastPlayed; // days before this are filed away

    const played = cutoff ? groups.filter(group => group.date < cutoff) : [];
    const rest = cutoff ? groups.filter(group => group.date >= cutoff) : groups;
    const playedGames = played.reduce((count, group) => count + group.entries.filter(e => !e.noGames).length, 0);

    const resultsHtml = played.length ? `
        <div class="schedule-results ${scheduleResultsOpen ? "open" : ""}" id="schedule-results">
            <button type="button" class="schedule-results-toggle" id="schedule-results-toggle"
                aria-expanded="${scheduleResultsOpen ? "true" : "false"}" aria-controls="schedule-results-body"
                onclick="toggleScheduleResults()">
                <span class="schedule-results-title">Game Results</span>
                <span class="schedule-results-count">${playedGames} earlier game${playedGames === 1 ? "" : "s"}</span>
                <span class="schedule-results-chevron">${scheduleResultsOpen ? "Hide ▴" : "Show ▾"}</span>
            </button>
            <div class="schedule-results-body" id="schedule-results-body">
                ${played.map(scheduleDayHtml).join("")}
            </div>
        </div>
    ` : "";

    element.innerHTML = resultsHtml + rest.map(scheduleDayHtml).join("");

    // The page is redrawn every time a score changes, so any game that
    // was open is brought up to date rather than closed.
    refreshOpenGameDetails("schedule");
}

function toggleScheduleResults() {
    scheduleResultsOpen = !scheduleResultsOpen;

    const section = document.getElementById("schedule-results");
    const toggle = document.getElementById("schedule-results-toggle");
    if (!section || !toggle) return;

    section.classList.toggle("open", scheduleResultsOpen);
    toggle.setAttribute("aria-expanded", scheduleResultsOpen ? "true" : "false");
    toggle.querySelector(".schedule-results-chevron").textContent = scheduleResultsOpen ? "Hide ▴" : "Show ▾";
}

// "#<number> Name" tag for an event row: the player's nickname, or his
// last name if he doesn't have one (the same names the Rinkside Report uses).
function scheduleEventPlayerTag(playerId) {
    if (playerId == null) return "";
    const player = PLAYERS.find(p => String(p.id) === String(playerId));
    if (!player) return "";
    const name = player.nickname || player.last;
    return player.number != null ? `#${player.number} ${name}` : name;
}

// 1 -> "1st", 2 -> "2nd", 11 -> "11th", 22 -> "22nd".
function ordinalNumber(n) {
    const tens = n % 100;
    if (tens >= 11 && tens <= 13) return `${n}th`;
    return n + ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th");
}

// Builds the game detail markup: a "Starting Goalies" section up front
// (the first goalie each team listed), followed by the chronological feed
// of goals, penalties and goalie changes. A goalie change is shown at the
// time the previous goalie came out, which is how the score sheet (and
// game_goalie_periods.time_out) records it. Each row shows the team's
// logo, the event type, and the player(s) involved by number and nickname (or last name) -- this
// is the public schedule view, so it stays lighter on detail than Admin's
// full Enter Game Results screen.
function renderScheduleGameDetail(game, goals, periods, penalties, options = {}) {
    const awayTeam = getTeam(game.away);
    const homeTeam = getTeam(game.home);
    const awayTeamId = awayTeam ? awayTeam.id : null;

    function sideCodeForTeamId(teamId) {
        return String(teamId) === String(awayTeamId) ? game.away : game.home;
    }

    function periodTimeLabel(period, time) {
        return `P${period}${time ? ` ${time}` : ""}`;
    }

    // Sort key: period order first, then descending clock time within the
    // period (the game clock counts down, so a higher reading happened
    // earlier) -- entries with no recorded time sort as "top of period".
    // The third value breaks ties: a goal scored at the exact moment a
    // goalie came out is listed before the change, since it was scored on
    // the goalie coming out.
    function sortKey(period, time, order = 0) {
        const periodIndex = GOALIE_STATS_PERIOD_ORDER.indexOf(period);
        const seconds = parseClockToSeconds(time);
        return [periodIndex === -1 ? GOALIE_STATS_PERIOD_ORDER.length : periodIndex, seconds == null ? Infinity : -seconds, order];
    }

    // Each team's goalies in the order they played: the first one started
    // the game, and every one after came in when the one before came out.
    const otSeconds = overtimeLengthSeconds(goals, periods);
    const startingGoalieEntries = [];
    const inNetEntries = [];
    const goalieChangeEntries = [];

    [...new Set(periods.map(gp => String(gp.team_id)))]
        .sort((a, b) => (a === String(awayTeamId) ? 0 : 1) - (b === String(awayTeamId) ? 0 : 1))
        .forEach(teamId => {
            const teamRows = periods
                .filter(gp => String(gp.team_id) === teamId)
                .sort((a, b) => a.id - b.id);

            buildGoalieTimeline(teamRows, otSeconds).forEach((stint, i, timeline) => {
                // Whoever's last in the order is the one in net now.
                if (i === timeline.length - 1) inNetEntries.push({ teamId, goalieId: stint.goalieId });

                if (i === 0) {
                    startingGoalieEntries.push({ teamId, goalieId: stint.goalieId });
                    return;
                }
                const cameOut = timeline[i - 1];
                goalieChangeEntries.push({
                    teamId,
                    goalieId: stint.goalieId,
                    outGoalieId: cameOut.goalieId,
                    period: cameOut.row.period,
                    time: normalizeClockText(cameOut.row.time_out)
                });
            });
        });

    const startingGoaliesHtml = startingGoalieEntries
        .map(entry => `
            <div class="schedule-event-row is-starting-goalie">
                <span class="schedule-event-team">${teamBadge(sideCodeForTeamId(entry.teamId))}</span>
                <span class="schedule-event-main">
                    <span class="schedule-event-label">Starting Goalie</span>
                    <span class="schedule-event-detail">${scheduleEventPlayerTag(entry.goalieId)}</span>
                </span>
                <span class="schedule-event-time">P1</span>
            </div>
        `).join("");

    const events = [];

    goals.forEach(goal => {
        const scorerTag = scheduleEventPlayerTag(goal.scorer_id);
        const assistTags = [goal.assist1_id, goal.assist2_id]
            .map(scheduleEventPlayerTag)
            .filter(Boolean);

        events.push({
            teamCode: sideCodeForTeamId(goal.team_id),
            label: String(goal.period) === "SO" ? "Shootout Goal" : "Goal",
            isGoal: String(goal.period) !== "SO",
            detail: scorerTag,
            subDetail: assistTags.length ? `assist: ${assistTags.join(", ")}` : "",
            cssClass: "is-goal",
            timeLabel: periodTimeLabel(goal.period, normalizeClockText(goal.game_time)),
            key: sortKey(goal.period, goal.game_time)
        });
    });

    penalties.forEach(penalty => {
        events.push({
            teamCode: sideCodeForTeamId(penalty.team_id),
            label: penalty.minutes ? `Penalty (${penalty.minutes} min)` : "Penalty",
            detail: scheduleEventPlayerTag(penalty.player_id),
            subDetail: penalty.infraction || "",
            cssClass: "is-penalty",
            timeLabel: periodTimeLabel(penalty.period, normalizeClockText(penalty.game_time)),
            key: sortKey(penalty.period, penalty.game_time)
        });
    });

    // Goalie changes -- the starting goalies are already shown up top, so
    // they don't also appear in this timeline.
    goalieChangeEntries.forEach(change => {
        const outTag = scheduleEventPlayerTag(change.outGoalieId);
        const hasTime = GOALIE_CLOCK_PERIODS.includes(change.period);
        events.push({
            teamCode: sideCodeForTeamId(change.teamId),
            label: "Goalie Change",
            detail: scheduleEventPlayerTag(change.goalieId),
            subDetail: outTag ? `in for ${outTag}` : "",
            cssClass: "is-goalie-shift",
            timeLabel: hasTime ? periodTimeLabel(change.period, change.time) : "",
            key: sortKey(change.period, change.time, 1)
        });
    });

    events.sort((a, b) => {
        if (a.key[0] !== b.key[0]) return a.key[0] - b.key[0];
        if (a.key[1] !== b.key[1]) return a.key[1] - b.key[1];
        return a.key[2] - b.key[2];
    });

    // Goals are numbered per team, in the order they went in: the Oilers'
    // "1st Goal", then the Habs' own "1st Goal", and so on (a shootout goal
    // isn't counted as one of the game's goals).
    const goalCounts = {};
    events.forEach(event => {
        if (!event.isGoal) return;
        goalCounts[event.teamCode] = (goalCounts[event.teamCode] || 0) + 1;
        event.label = `${ordinalNumber(goalCounts[event.teamCode])} Goal`;
    });

    const eventRowHtml = event => `
        <div class="schedule-event-row ${event.cssClass}">
            <span class="schedule-event-team">${teamBadge(event.teamCode)}</span>
            <span class="schedule-event-main">
                <span class="schedule-event-label">${event.label}</span>
                ${event.detail ? `<span class="schedule-event-detail">${event.detail}</span>` : ""}
                ${event.subDetail ? `<span class="schedule-event-subdetail">(${event.subDetail})</span>` : ""}
            </span>
            <span class="schedule-event-time">${event.timeLabel}</span>
        </div>
    `;

    const eventsHtml = events.map(eventRowHtml).join("");

    // A game that's still on (the home page's "Watch live"): who's in
    // net right now, then everything that's happened with the latest first.
    if (options.live) {
        const inNetHtml = inNetEntries.map(entry => `
            <div class="schedule-event-row is-starting-goalie">
                <span class="schedule-event-team">${teamBadge(sideCodeForTeamId(entry.teamId))}</span>
                <span class="schedule-event-main">
                    <span class="schedule-event-label">In Net</span>
                    <span class="schedule-event-detail">${scheduleEventPlayerTag(entry.goalieId)}</span>
                </span>
                <span class="schedule-event-time"></span>
            </div>
        `).join("");

        const latestFirstHtml = events.slice().reverse().map(eventRowHtml).join("");

        return `
            ${inNetHtml ? `
                <div class="schedule-detail-section">
                    <h5>In Net Now</h5>
                    ${inNetHtml}
                </div>
            ` : ""}
            <div class="schedule-detail-section">
                <h5>Game Events — latest first</h5>
                ${latestFirstHtml || `<p class="schedule-detail-empty">Nothing yet. Goals and penalties show here as they happen.</p>`}
            </div>
        `;
    }

    if (!startingGoaliesHtml && !eventsHtml) {
        return `<p class="schedule-detail-empty">No game events recorded for this game.</p>`;
    }

    return `
        ${startingGoaliesHtml ? `
            <div class="schedule-detail-section">
                <h5>Starting Goalies</h5>
                ${startingGoaliesHtml}
            </div>
        ` : ""}
        ${eventsHtml ? `
            <div class="schedule-detail-section">
                <h5>Game Events</h5>
                ${eventsHtml}
            </div>
        ` : ""}
    `;
}


/* =========================================
   SCHEDULE — PRINT / EXPORT ONE-PAGE SCHEDULE
   ========================================= */

const PRINT_MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "MMM DD, YYYY" date for the printable sheet -- no weekday (every JOHL
// game is a Sunday, so it'd just be dead weight) and built by hand rather
// than left to toLocaleDateString so the format never varies, and kept on
// one line via white-space:nowrap in the print CSS.
function formatDateCompact(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return `${PRINT_MONTH_ABBR[m - 1]} ${String(d).padStart(2, "0")}, ${y}`;
}

// Builds the hidden print sheet's markup: every game in the season (not
// just whichever team filter is active on screen -- the printable copy is
// always the full schedule), plus a sponsors line-up at the bottom. Called
// fresh every time the print button is used so it always reflects the
// latest schedule data.
function printableScheduleRowHtml(game) {
    const isTbd = game.home === "TBD" || game.away === "TBD";
    const matchup = isTbd
        ? `${teamName(game.away)} vs. ${teamName(game.home)}`
        : `${teamName(game.away)} @ ${teamName(game.home)}`;
    const locationLabel = game.location && game.location !== "Jordan Arena" ? ` — ${game.location}` : "";
    let resultLabel = "";
    if (game.status === "final") {
        resultLabel = ` &nbsp;<strong>${game.awayScore ?? 0}–${game.homeScore ?? 0}</strong>${game.wentOT ? " (OT)" : ""}`;
    }

    return `
        <div class="print-game-row">
            <span class="print-game-date">${formatDateCompact(game.date)}</span>
            <span class="print-game-time">${formatTime12h(game.time)}</span>
            <span class="print-game-matchup">${matchup}${locationLabel}${resultLabel}</span>
        </div>
    `;
}

function printableRosterRowHtml(player) {
    return `
        <div class="print-roster-row">
            <span>${player.first} ${player.last}${isGoaliePosition(player.position) ? " (G)" : ""}</span>
            <span>${player.number != null ? "#" + player.number : ""}</span>
        </div>
    `;
}

// Builds the hidden print sheet's markup. When "All Teams" is selected on
// screen it's the whole season plus every sponsor; when a specific team's
// filter is active, the print/export only includes that team's own games
// (who they play and when) plus that team's roster (name + number) and
// sponsor, since that's what a player from that team actually wants on a
// one-page printout. Called fresh every time the print button is used so
// it always reflects the latest schedule data and whichever filter is
// currently selected.
function buildPrintableScheduleHtml(teamCode) {
    const filterActive = !!teamCode && teamCode !== "ALL";

    let games = SCHEDULE.filter(g => !g.noGames);
    if (filterActive) {
        games = games.filter(g => g.home === teamCode || g.away === teamCode);
    }
    games = games.slice().sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));

    let columnsHtml;

    if (filterActive) {
        // One column of that team's games, plus a roster column alongside
        // it -- no need to split the (much shorter) game list in two.
        const gamesHtml = games.map(printableScheduleRowHtml).join("") ||
            `<p class="schedule-detail-empty">No games scheduled yet.</p>`;

        const roster = PLAYERS
            .filter(p => p.team === teamCode)
            .slice()
            .sort((a, b) => {
                if (a.number != null && b.number != null) return a.number - b.number;
                if (a.number != null) return -1;
                if (b.number != null) return 1;
                return a.last.localeCompare(b.last);
            });
        const rosterHtml = roster.map(printableRosterRowHtml).join("") ||
            `<p class="schedule-detail-empty">No players listed.</p>`;

        columnsHtml = `
            <div class="print-column print-column-schedule">${gamesHtml}</div>
            <div class="print-column print-roster-column">
                <h4>Roster</h4>
                ${rosterHtml}
            </div>
        `;
    } else {
        // Split the full season into two columns ourselves (rather than
        // relying on CSS multi-column, which several mobile browsers'
        // print/PDF engines render unreliably -- collapsing to one column
        // and spilling onto a second page). Two plain side-by-side blocks
        // print consistently everywhere.
        const midpoint = Math.ceil(games.length / 2);
        columnsHtml = `
            <div class="print-column">${games.slice(0, midpoint).map(printableScheduleRowHtml).join("")}</div>
            <div class="print-column">${games.slice(midpoint).map(printableScheduleRowHtml).join("")}</div>
        `;
    }

    // Always a full team-by-team sponsor directory at the bottom, listing
    // every team in the league and its sponsor -- regardless of whether a
    // team filter is active, since the ask here is specifically "list all
    // the teams and their sponsors", not just the filtered team's own.
    const allSponsors = typeof SPONSORS !== "undefined" ? SPONSORS : [];
    const sponsorsHtml = TEAMS.map(t => {
        const sponsor = allSponsors.find(s => s.team === t.code);
        if (!sponsor) return "";
        return `<span class="print-sponsor-item"><strong>${t.name}</strong> — ${sponsor.name}${sponsor.url ? ` (${sponsor.url.replace(/^https?:\/\//, "").replace(/\/$/, "")})` : ""}</span>`;
    }).filter(Boolean).join("");

    const team = filterActive ? getTeam(teamCode) : null;
    const subtitle = filterActive
        ? `${team ? team.name : teamCode} — 2026–27 Season Schedule`
        : "2026–27 Season Schedule — Jordan Arena unless noted";

    return `
        <div class="print-sheet-header">
            <h1>Jordan Oldtimers Hockey League</h1>
            <p>${subtitle}</p>
        </div>
        <div class="print-sheet-columns">
            ${columnsHtml}
        </div>
        ${sponsorsHtml ? `
            <div class="print-sponsors">
                <h4>Teams &amp; Sponsors</h4>
                <div class="print-sponsors-list">${sponsorsHtml}</div>
            </div>
        ` : ""}
    `;
}

// Populates the hidden print sheet and opens the browser's print dialog,
// where the person can print to a physical printer or choose "Save as
// PDF" to export it. Uses whichever team filter is currently selected on
// screen, so a player who's filtered to their own team gets just their
// games and roster. Restores the normal page view once printing is done
// (or cancelled) via the "afterprint" event.
function printFullSchedule() {
    const sheet = document.getElementById("schedule-print-sheet");
    if (!sheet) return;

    sheet.innerHTML = buildPrintableScheduleHtml(currentScheduleFilter);
    document.body.classList.add("printing-schedule");

    const restore = () => {
        document.body.classList.remove("printing-schedule");
        window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);

    window.print();
}

// Tracks whichever team filter is currently selected on schedule.html so a
// live update (from subscribeToGameUpdates) can re-render with the same
// filter still applied instead of resetting it to "ALL".
let currentScheduleFilter = "ALL";

function setupScheduleFilters() {
    const buttons = document.querySelectorAll(".filter-button");
    if (buttons.length === 0) return;

    // Honour ?team= query param on load
    const params = new URLSearchParams(window.location.search);
    const initialTeam = params.get("team");

    buttons.forEach(button => {
        if (initialTeam && button.dataset.team === initialTeam) {
            buttons.forEach(btn => btn.classList.remove("active"));
            button.classList.add("active");
        }

        button.addEventListener("click", () => {
            buttons.forEach(btn => btn.classList.remove("active"));
            button.classList.add("active");
            currentScheduleFilter = button.dataset.team;
            renderSchedule(currentScheduleFilter);
            updateSchedulePrintButtonLabel(currentScheduleFilter);
        });
    });

    currentScheduleFilter = initialTeam || "ALL";
    renderSchedule(currentScheduleFilter);
    updateSchedulePrintButtonLabel(currentScheduleFilter);
}

// Keeps the print button's own label honest about what it's about to
// export, since pressing it now only exports the selected team's games
// (plus their roster) once a team filter is active.
function updateSchedulePrintButtonLabel(teamCode) {
    const button = document.getElementById("schedule-print-button");
    if (!button) return;

    if (!teamCode || teamCode === "ALL") {
        button.textContent = "🖨️ Print / Export Full Schedule";
    } else {
        const team = getTeam(teamCode);
        button.textContent = `🖨️ Print / Export ${team ? team.name : teamCode} Schedule`;
    }
}


/* =========================================
   PLAYERS / ROSTERS (players.html)
   ========================================= */

function renderPlayers() {
    const element = document.getElementById("players-table");
    if (!element) return;

    const search = document.getElementById("player-search")?.value.toLowerCase() || "";
    const selectedTeam = document.getElementById("player-team")?.value || "ALL";

    const filtered = PLAYERS
        .filter(player => {
            const fullName = `${player.first} ${player.last} ${player.nickname || ""}`.toLowerCase();
            const matchesSearch = fullName.includes(search);
            const matchesTeam = selectedTeam === "ALL" || player.team === selectedTeam;
            return matchesSearch && matchesTeam;
        })
        .sort((a, b) => {
            if (a.team !== b.team) return a.team.localeCompare(b.team);
            // Numbered players first, ordered by number; unnumbered players
            // fall to the end, sorted by last name.
            if (a.number != null && b.number != null) return a.number - b.number;
            if (a.number != null) return -1;
            if (b.number != null) return 1;
            return a.last.localeCompare(b.last);
        });

    if (filtered.length === 0) {
        element.innerHTML = `<tr><td colspan="4">No players found.</td></tr>`;
        return;
    }

    element.innerHTML = filtered.map(player => `
        <tr class="clickable-row" onclick="window.location.href='players.html?player=${player.id}'">
            <td>${player.number != null ? `#${player.number}` : "—"}</td>
            <td><strong>${player.last}, ${player.first}</strong>${playerNicknameHtml(player)}</td>
            <td>
                <div class="roster-team">
                    ${teamBadge(player.team)}
                    <span>${teamName(player.team)}</span>
                </div>
            </td>
            <td>
                <span class="position-tag ${isGoaliePosition(player.position) ? "goalie" : ""}">
                    ${isGoaliePosition(player.position) ? "Goalie" : "Skater"}
                </span>
            </td>
        </tr>
    `).join("");

    const countEl = document.getElementById("player-count");
    if (countEl) {
        countEl.textContent = `${filtered.length} player${filtered.length === 1 ? "" : "s"}`;
    }
}

// A player, clicked from this table, the Teams roster, or the Leaders
// board (players.html?player=ID) gets a focused view instead of the
// full roster: their season line plus a per-game log. A skater's log
// lists every game he dressed for (score sheet attendance); a goalie's
// lists the games he has a goalie-period stint in.
async function renderPlayerDetail(playerId) {
    const detail = document.getElementById("player-detail");
    if (!detail) return false;

    const player = PLAYERS.find(p => String(p.id) === String(playerId));
    if (!player) {
        detail.style.display = "none";
        return false;
    }

    document.getElementById("players-page-title")?.style.setProperty("display", "none");
    document.querySelector(".player-controls")?.style.setProperty("display", "none");
    document.getElementById("players-roster-wrapper")?.style.setProperty("display", "none");
    detail.style.display = "";

    const isGoalie = isGoaliePosition(player.position);
    const gameLookup = {};
    SCHEDULE.forEach(g => { gameLookup[g.id] = g; });

    function opponentLabel(game) {
        const opponent = game.home === player.team ? game.away : game.home;
        const atOrVs = game.home === player.team ? "vs" : "@";
        return `${atOrVs} ${teamName(opponent)}`;
    }

    function gameSortKey(game) {
        return `${game.date} ${game.time || ""}`;
    }

    let summaryHtml, columnsHtml, rowsHtml, logHtml;

    if (isGoalie) {
        const stats = await computeGoalieStats();
        const s = stats && stats[player.id];
        const gp = s ? s.games.size : 0;
        const ga = s ? s.ga : 0;
        const minutesPlayed = s ? s.secondsPlayed / 60 : 0;
        const gaa = s ? computeGaa(s.gaTimed, s.secondsPlayed) : 0;

        summaryHtml = `
            <div class="player-detail-stats">
                <div><span>${gp}</span><label>GP</label></div>
                <div><span>${minutesPlayed.toFixed(1)}</span><label>Minutes</label></div>
                <div><span>${ga}</span><label>GA</label></div>
                <div><span>${gaa.toFixed(2)}</span><label>GAA</label></div>
                ${goalieShootoutRecord(s) ? `<div><span>${goalieShootoutRecord(s)}</span><label>Shootout W-L</label></div>` : ""}
            </div>
        `;

        logHtml = goalieGameLogTableHtml(player, s);
    } else {
        const stats = await computeSkaterStats();
        const s = stats && stats[player.id];
        const gp = s ? s.games.size : 0;
        const goals = s ? s.goals : 0;
        const assists = s ? s.assists : 0;

        summaryHtml = `
            <div class="player-detail-stats">
                <div><span>${gp}</span><label>GP</label></div>
                <div><span>${goals}</span><label>G</label></div>
                <div><span>${assists}</span><label>A</label></div>
                <div><span>${goals + assists}</span><label>PTS</label></div>
                ${s && s.soGoals ? `<div><span>${s.soGoals}</span><label>Shootout goals</label></div>` : ""}
            </div>
        `;

        // Skaters get the shared game-by-game table (every game dressed,
        // plus the scoring plays behind each point).
        logHtml = skaterGameLogTableHtml(player, skaterGameLog(s));
    }

    detail.innerHTML = `
        <a href="players.html" class="link-button">← All players</a>

        <div class="player-detail-card">
            ${teamBadge(player.team)}
            <div>
                <h2>${player.first} ${player.last}${playerNicknameHtml(player)} ${player.number != null ? `<span class="player-detail-number">#${player.number}</span>` : ""}</h2>
                <p>${teamName(player.team)} &middot; ${isGoalie ? "Goalie" : "Skater"}</p>
            </div>
        </div>

        ${summaryHtml}

        <h4>Game Log</h4>
        ${logHtml ? logHtml : rowsHtml ? `
            <div class="table-wrapper">
                <table class="standings-table">
                    <thead><tr>${columnsHtml}</tr></thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
        ` : `<p class="roster-empty">No recorded games yet this season.</p>`}
    `;

    return true;
}

function setupPlayerFilters() {
    const search = document.getElementById("player-search");
    const team = document.getElementById("player-team");

    const params = new URLSearchParams(window.location.search);

    // A specific player (from the Teams roster, this table, or Leaders)
    // gets the focused game-log view instead of the roster table.
    const playerId = params.get("player");
    if (playerId && document.getElementById("player-detail")) {
        renderPlayerDetail(playerId);
        return;
    }

    // Honour ?team= query param on load (from a team card link)
    const initialTeam = params.get("team");
    if (initialTeam && team) {
        team.value = initialTeam;
    }

    if (search) search.addEventListener("input", renderPlayers);
    if (team) team.addEventListener("change", renderPlayers);

    renderPlayers();
}


/* =========================================
   SPONSORS (home page)
   ========================================= */

function renderSponsors() {
    const element = document.getElementById("sponsor-grid");
    if (!element) return;

    element.innerHTML = SPONSORS.map(sponsor => {
        const team = getTeam(sponsor.team);
        const teamLabel = team ? `Proud sponsor of the ${team.name}` : "";
        const inner = `
            <div class="sponsor-name">${sponsor.name}</div>
            ${teamLabel ? `<p class="sponsor-team">${teamLabel}</p>` : ""}
            ${sponsor.blurb ? `<p class="sponsor-blurb">${sponsor.blurb}</p>` : ""}
        `;

        if (sponsor.url) {
            return `<a class="sponsor-card" href="${sponsor.url}" target="_blank" rel="noopener">${inner}</a>`;
        }
        return `<div class="sponsor-card">${inner}</div>`;
    }).join("");
}


/* =========================================
   STANDINGS (standings.html)
   ========================================= */

// Standard beer-league points: Win = 2, OT/shootout loss = 1, Tie = 1,
// regulation loss = 0. Only "final" games count; live/scheduled games
// (and bye weeks) are ignored until they're marked final in admin.
function computeStandings() {
    const stats = {};

    TEAMS.forEach(team => {
        stats[team.code] = { code: team.code, gp: 0, w: 0, l: 0, t: 0, otl: 0, gf: 0, ga: 0 };
    });

    SCHEDULE.forEach(game => {
        if (game.noGames || game.status !== "final") return;
        if (game.home === "TBD" || game.away === "TBD") return;

        const home = stats[game.home];
        const away = stats[game.away];
        if (!home || !away) return;

        const homeScore = game.homeScore ?? 0;
        const awayScore = game.awayScore ?? 0;

        home.gp++; away.gp++;
        home.gf += homeScore; home.ga += awayScore;
        away.gf += awayScore; away.ga += homeScore;

        if (homeScore === awayScore) {
            home.t++; away.t++;
        } else if (homeScore > awayScore) {
            home.w++;
            if (game.wentOT) away.otl++; else away.l++;
        } else {
            away.w++;
            if (game.wentOT) home.otl++; else home.l++;
        }
    });

    return Object.values(stats)
        .map(s => ({ ...s, pts: s.w * 2 + s.otl + s.t }))
        .sort((a, b) => {
            if (b.pts !== a.pts) return b.pts - a.pts;
            if (b.w !== a.w) return b.w - a.w;
            const diffA = a.gf - a.ga;
            const diffB = b.gf - b.ga;
            if (diffB !== diffA) return diffB - diffA;
            if (b.gf !== a.gf) return b.gf - a.gf;
            return teamName(a.code).localeCompare(teamName(b.code));
        });
}

// Teams whose game list is open on the Standings page -- kept across the
// live redraws so an open team doesn't snap shut when a score comes in.
const STANDINGS_OPEN_TEAMS = new Set();
const STANDINGS_OPEN_GAMES = new Set();   // "CODE|gameId"

// One team's finished games, oldest first, each from that team's side:
// result (W / L / OTL / T), opponent, home or away, and the score with
// the team's goals first.
function teamGameResults(code) {
    return SCHEDULE
        .filter(game => !game.noGames && game.status === "final" && (game.home === code || game.away === code))
        .slice()
        .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))
        .map(game => {
            const isHome = game.home === code;
            const gf = (isHome ? game.homeScore : game.awayScore) ?? 0;
            const ga = (isHome ? game.awayScore : game.homeScore) ?? 0;
            let result;
            if (gf === ga) result = "T";
            else if (gf > ga) result = "W";
            else result = game.wentOT ? "OTL" : "L";
            return { game, isHome, opponent: isHome ? game.away : game.home, gf, ga, result };
        });
}

// "W3" style current streak, counting back from the latest game.
function teamStreak(results) {
    if (!results.length) return "";
    const last = results[results.length - 1].result;
    let count = 0;
    for (let i = results.length - 1; i >= 0 && results[i].result === last; i--) count++;
    return `${last}${count}`;
}

const RESULT_LABELS = { W: "Win", L: "Loss", OTL: "OT loss", T: "Tie" };

function standingsTeamGamesHtml(code) {
    const results = teamGameResults(code);

    if (!results.length) {
        return `
            <div class="leader-detail">
                <p class="roster-empty">No games played yet.</p>
                <a class="link-button" href="teams.html?team=${code}">Team page →</a>
            </div>
        `;
    }

    const lastFive = results.slice(-5).map(r => `<span class="result-pill result-${r.result.toLowerCase()}" title="${RESULT_LABELS[r.result]}">${r.result}</span>`).join("");
    const rows = results.map(r => {
        const key = `${code}|${r.game.id}`;
        const isOpen = STANDINGS_OPEN_GAMES.has(key);
        return `
            <tr class="clickable-row standings-game-row ${isOpen ? "expanded" : ""}" data-game-key="${key}" tabindex="0" aria-expanded="${isOpen}">
                <td><span class="leader-chevron">▸</span> ${formatDateShort(r.game.date)}</td>
                <td>
                    <div class="standings-team standings-opponent">
                        <span class="home-away">${r.isHome ? "vs" : "@"}</span>
                        ${teamBadge(r.opponent)}
                        <span>${teamName(r.opponent)}</span>
                    </div>
                </td>
                <td><span class="result-pill result-${r.result.toLowerCase()}">${r.result}</span></td>
                <td><strong>${r.gf}–${r.ga}</strong>${r.game.wentOT && r.result !== "T" ? ` <span class="game-ot-tag">OT</span>` : ""}</td>
            </tr>
            <tr class="standings-game-detail" data-detail-for-game="${key}" ${isOpen ? "" : "hidden"}>
                <td colspan="4"><div data-game-detail="${r.game.id}">${isOpen ? (gameDetailCachedHtml(r.game.id) || `<p class="schedule-detail-loading">Loading game details…</p>`) : ""}</div></td>
            </tr>
        `;
    }).join("");

    return `
        <div class="leader-detail">
            <div class="standings-form">
                <span>Last ${Math.min(5, results.length)}:</span> ${lastFive}
                <span class="standings-streak">Streak: <strong>${teamStreak(results)}</strong></span>
            </div>
            <div class="table-wrapper">
                <table class="standings-table game-log-table standings-games-table">
                    <thead><tr><th>Date</th><th>Opponent</th><th>Result</th><th>Score</th></tr></thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
            <p class="standings-hint">Tap a game for goals, goalies and penalties.</p>
            <a class="link-button" href="teams.html?team=${code}">Team page →</a>
        </div>
    `;
}

function toggleStandingsTeam(code) {
    const open = !STANDINGS_OPEN_TEAMS.has(code);
    if (open) STANDINGS_OPEN_TEAMS.add(code); else STANDINGS_OPEN_TEAMS.delete(code);

    const row = document.querySelector(`tr.standings-row[data-team="${code}"]`);
    const detail = document.querySelector(`tr.standings-detail-row[data-detail-for="${code}"]`);
    if (!row || !detail) return;

    if (open) detail.firstElementChild.innerHTML = standingsTeamGamesHtml(code);
    detail.hidden = !open;
    row.classList.toggle("expanded", open);
    row.setAttribute("aria-expanded", String(open));
}

function toggleStandingsGame(key) {
    const open = !STANDINGS_OPEN_GAMES.has(key);
    if (open) STANDINGS_OPEN_GAMES.add(key); else STANDINGS_OPEN_GAMES.delete(key);

    const row = document.querySelector(`tr.standings-game-row[data-game-key="${key}"]`);
    const detail = document.querySelector(`tr.standings-game-detail[data-detail-for-game="${key}"]`);
    if (!row || !detail) return;

    detail.hidden = !open;
    row.classList.toggle("expanded", open);
    row.setAttribute("aria-expanded", String(open));

    if (open) {
        const gameId = key.split("|")[1];
        const game = SCHEDULE.find(g => String(g.id) === gameId);
        const panel = detail.querySelector("[data-game-detail]");
        panel.innerHTML = gameDetailCachedHtml(gameId) || `<p class="schedule-detail-loading">Loading game details…</p>`;
        if (game && gameDetailIsStale(game)) loadGameDetail(gameId);
    }
}

function renderStandings() {
    const element = document.getElementById("standings-table");
    if (!element) return;

    const standings = computeStandings();

    // Each team row toggles a row under it listing every game the team
    // has played -- win, loss, OT loss or tie -- and each of those games
    // opens up the same goals / goalies / penalties panel as the Schedule.
    element.innerHTML = standings.map(s => {
        const isOpen = STANDINGS_OPEN_TEAMS.has(s.code);
        return `
        <tr class="clickable-row standings-row ${isOpen ? "expanded" : ""}" data-team="${s.code}" tabindex="0" aria-expanded="${isOpen}">
            <td class="team-name-cell">
                <div class="standings-team">
                    <span class="leader-chevron">▸</span>
                    ${teamBadge(s.code)}
                    <span>${teamName(s.code)}</span>
                </div>
            </td>
            <td>${s.gp}</td>
            <td>${s.w}</td>
            <td>${s.l}</td>
            <td>${s.t}</td>
            <td>${s.otl}</td>
            <td>${s.gf}</td>
            <td>${s.ga}</td>
            <td><strong>${s.pts}</strong></td>
        </tr>
        <tr class="leader-detail-row standings-detail-row" data-detail-for="${s.code}" ${isOpen ? "" : "hidden"}>
            <td colspan="9">${isOpen ? standingsTeamGamesHtml(s.code) : ""}</td>
        </tr>
    `;
    }).join("");

    // Re-read any open game panels that are out of date after a redraw.
    STANDINGS_OPEN_GAMES.forEach(key => {
        const gameId = key.split("|")[1];
        const game = SCHEDULE.find(g => String(g.id) === gameId);
        if (game && gameDetailIsStale(game) && document.querySelector(`[data-detail-for-game="${key}"] [data-game-detail]`)) {
            loadGameDetail(gameId);
        }
    });

    // One set of listeners on the table body, so redraws don't stack them.
    if (element.dataset.bound) return;
    element.dataset.bound = "1";

    function handle(target) {
        if (target.closest("a")) return false;
        const gameRow = target.closest("tr.standings-game-row");
        if (gameRow) { toggleStandingsGame(gameRow.dataset.gameKey); return true; }
        const teamRow = target.closest("tr.standings-row");
        if (teamRow) { toggleStandingsTeam(teamRow.dataset.team); return true; }
        return false;
    }

    element.addEventListener("click", e => handle(e.target));
    element.addEventListener("keydown", e => {
        if ((e.key === "Enter" || e.key === " ") && e.target.matches("tr.standings-row, tr.standings-game-row")) {
            e.preventDefault();
            handle(e.target);
        }
    });
}


/* =========================================
   LEADERS (leaders.html)
   ========================================= */

// Skater stats (goals, assists, games played), keyed by player id --
// shared by the Leaders page, the Teams page roster, and a player's own
// game log.
//
// GP is every game the player DRESSED for: the attendance the timekeeper
// checks off on the score sheet (game_attendance). A goal, assist or
// penalty also counts as an appearance, so a player the timekeeper forgot
// to check in still gets the game.
//
// perGame[gameId] = { goals, assists, plays: [...] } for every game
// played (including pointless ones), where each play is one goal the
// player figured in -- { role: "G" | "A", period, time, scorerId,
// assistIds } -- so a game log can show exactly where the points came
// from. Cached for the life of the page since these pages don't need it
// to update live.
let SKATER_STATS_CACHE = null;

async function computeSkaterStats() {
    if (SKATER_STATS_CACHE) return SKATER_STATS_CACHE;

    const [
        { data: goals, error: goalsError },
        { data: penalties, error: penaltiesError },
        { data: attendance, error: attendanceError }
    ] = await Promise.all([
        supabaseClient.from("game_goals").select("id, game_id, period, game_time, scorer_id, assist1_id, assist2_id").order("id"),
        supabaseClient.from("game_penalties").select("game_id, player_id"),
        supabaseClient.from("game_attendance").select("game_id, player_id")
    ]);

    if (goalsError || penaltiesError || attendanceError) {
        console.error("Error loading skater stats:", goalsError || penaltiesError || attendanceError);
        return null;
    }

    const stats = {};
    function statsFor(playerId) {
        if (!stats[playerId]) {
            stats[playerId] = { playerId, games: new Set(), goals: 0, assists: 0, soGoals: 0, perGame: {} };
        }
        return stats[playerId];
    }
    // Marks a game as played and returns that game's line for the player.
    function appear(gameId, playerId) {
        if (!playerId) return null;
        const s = statsFor(playerId);
        const key = String(gameId);
        s.games.add(key);
        if (!s.perGame[key]) s.perGame[key] = { goals: 0, assists: 0, soGoals: 0, plays: [] };
        return s.perGame[key];
    }

    (attendance || []).forEach(a => appear(a.game_id, a.player_id));

    (goals || []).forEach(g => {
        const assistIds = [g.assist1_id, g.assist2_id].filter(Boolean);
        const play = role => ({ role, period: g.period, time: g.game_time, scorerId: g.scorer_id, assistIds });

        const scorerLine = appear(g.game_id, g.scorer_id);
        // A shootout goal is its own stat: it isn't a goal or a point in
        // the game, and nobody gets an assist on it.
        if (scorerLine && g.period === "SO") {
            stats[g.scorer_id].soGoals++;
            scorerLine.soGoals++;
            scorerLine.plays.push(play("SO"));
            return;
        }
        if (scorerLine) {
            stats[g.scorer_id].goals++;
            scorerLine.goals++;
            scorerLine.plays.push(play("G"));
        }
        assistIds.forEach(id => {
            const line = appear(g.game_id, id);
            stats[id].assists++;
            line.assists++;
            line.plays.push(play("A"));
        });
    });

    // A penalty with no points still counts as a game appearance.
    (penalties || []).forEach(p => appear(p.game_id, p.player_id));

    SKATER_STATS_CACHE = stats;
    return stats;
}

// "1" -> "1st", "OT" -> "OT", etc. for a scoring play.
function periodShortLabel(period) {
    const labels = { "1": "1st", "2": "2nd", "3": "3rd" };
    return labels[period] || period || "";
}

// "Oct 25" -- compact date for game-log tables.
function formatDateShort(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
}

function playerLastName(playerId) {
    const p = PLAYERS.find(pl => String(pl.id) === String(playerId));
    return p ? p.last : "?";
}

// One skater's season, game by game: every game he played (oldest first),
// with that game's G/A and the scoring plays behind them.
function skaterGameLog(s) {
    if (!s) return [];
    const gameLookup = {};
    SCHEDULE.forEach(g => { gameLookup[String(g.id)] = g; });

    return Object.keys(s.perGame)
        .map(id => ({ game: gameLookup[id], line: s.perGame[id] }))
        .filter(row => row.game)
        .sort((a, b) => `${a.game.date} ${a.game.time || ""}`.localeCompare(`${b.game.date} ${b.game.time || ""}`));
}

// The scoring plays behind one game's points, as small chips:
// "Goal · 2nd 5:10 (Smith, Jones)" / "Assist · 1st 12:40 on Brown".
function scoringPlaysHtml(plays) {
    if (!plays || !plays.length) return `<span class="game-log-none">—</span>`;
    return plays.map(play => {
        const when = `${periodShortLabel(play.period)}${play.time ? " " + play.time : ""}`;
        if (play.role === "SO") {
            return `<span class="play-chip play-shootout"><strong>Shootout goal</strong> <span class="play-meta">(not counted in G or PTS)</span></span>`;
        }
        if (play.role === "G") {
            const helpers = play.assistIds.length
                ? ` <span class="play-meta">(${play.assistIds.map(playerLastName).join(", ")})</span>`
                : ` <span class="play-meta">(unassisted)</span>`;
            return `<span class="play-chip play-goal"><strong>Goal</strong> · ${when}${helpers}</span>`;
        }
        return `<span class="play-chip play-assist"><strong>Assist</strong> · ${when} <span class="play-meta">on ${playerLastName(play.scorerId)}</span></span>`;
    }).join("");
}

// Game-by-game table for a skater, shared by the Leaders expansion and
// the player page.
function skaterGameLogTableHtml(player, log) {
    if (!log.length) return `<p class="roster-empty">No games recorded yet this season.</p>`;

    const rows = log.map(({ game, line }) => {
        const home = game.home === player.team;
        const opponent = `${home ? "vs" : "@"} ${teamName(home ? game.away : game.home)}`;
        const pts = line.goals + line.assists;
        return `
            <tr class="${pts ? "" : "game-log-quiet"}">
                <td>${formatDateShort(game.date)}</td>
                <td>${opponent}</td>
                <td>${line.goals}</td>
                <td>${line.assists}</td>
                <td><strong>${pts}</strong></td>
                <td class="game-log-plays">${scoringPlaysHtml(line.plays)}</td>
            </tr>
        `;
    }).join("");

    return `
        <div class="table-wrapper">
            <table class="standings-table game-log-table">
                <thead><tr><th>Date</th><th>Opponent</th><th>G</th><th>A</th><th>PTS</th><th>Scoring plays</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
    `;
}

// Turns the raw computeSkaterStats() map into display-ready rows, sorted
// points-then-goals-then-name -- shared by the Leaders page and the
// Teams page roster.
function skaterStatsRows(stats) {
    return Object.values(stats)
        .map(s => {
            const player = PLAYERS.find(p => String(p.id) === String(s.playerId));
            if (!player) return null;
            const team = TEAMS.find(t => t.code === player.team);
            const points = s.goals + s.assists;
            return { player, team, gp: s.games.size, goals: s.goals, assists: s.assists, points, soGoals: s.soGoals || 0 };
        })
        .filter(row => row !== null)
        .sort((a, b) => {
            if (b.points !== a.points) return b.points - a.points;
            if (b.goals !== a.goals) return b.goals - a.goals;
            return (a.player.last || "").localeCompare(b.player.last || "");
        });
}

async function renderLeaders() {
    const table = document.getElementById("leaders-table");
    if (!table) return;

    const stats = await computeSkaterStats();
    if (!stats) {
        table.innerHTML = `<tr><td colspan="9">Unable to load the leaderboard right now.</td></tr>`;
        return;
    }

    const rows = skaterStatsRows(stats).filter(row => !isGoaliePosition(row.player.position));

    if (!rows.length) {
        table.innerHTML = `<tr><td colspan="9">No goals have been recorded yet this season.</td></tr>`;
        return;
    }

    // Each player row toggles a detail row right under it with his game
    // log -- every game played, and where each point came from.
    table.innerHTML = rows.map((row, index) => `
        <tr class="clickable-row leader-row" data-player="${row.player.id}" tabindex="0" aria-expanded="false">
            <td>${index + 1}</td>
            <td>${row.player.number != null ? "#" + row.player.number : "—"}</td>
            <td><span class="leader-chevron">▸</span> ${row.player.last}, ${row.player.first}${playerNicknameHtml(row.player)}</td>
            <td>${row.team ? row.team.name : ""}</td>
            <td>${row.gp}</td>
            <td>${row.goals}</td>
            <td>${row.assists}</td>
            <td><strong>${row.points}</strong></td>
            <td>${row.soGoals || ""}</td>
        </tr>
        <tr class="leader-detail-row" data-detail-for="${row.player.id}" hidden>
            <td colspan="9"></td>
        </tr>
    `).join("");

    function toggle(rowEl) {
        const playerId = rowEl.dataset.player;
        const detail = table.querySelector(`tr[data-detail-for="${playerId}"]`);
        if (!detail) return;
        const opening = detail.hidden;

        if (opening && !detail.dataset.built) {
            const player = PLAYERS.find(p => String(p.id) === String(playerId));
            detail.firstElementChild.innerHTML = `
                <div class="leader-detail">
                    ${skaterGameLogTableHtml(player, skaterGameLog(stats[playerId]))}
                    <a class="link-button" href="players.html?player=${playerId}">Full player page →</a>
                </div>
            `;
            detail.dataset.built = "1";
        }

        detail.hidden = !opening;
        rowEl.setAttribute("aria-expanded", String(opening));
        rowEl.classList.toggle("expanded", opening);
    }

    table.querySelectorAll(".leader-row").forEach(rowEl => {
        rowEl.addEventListener("click", () => toggle(rowEl));
        rowEl.addEventListener("keydown", e => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(rowEl); }
        });
    });
}


/* =========================================
   GOALIE STATS (leaders.html)

   Goals-against only (no shots-against are tracked, so no save %).

   Each team's goalies for a game are entered the way the paper score
   sheet records them: one row per goalie, in the order they played,
   with the period and clock time that goalie CAME OUT of the net
   (game_goalie_periods.period / time_out). The goalie who finished the
   game has no time, because he never came out.

   From that, the game is laid out on one running clock from the opening
   faceoff, and each goalie owns the stretch from the moment the previous
   goalie came out to the moment he came out himself. A goal is charged
   to whoever owned the stretch it was scored in. A goal scored at the
   exact time a goalie came out is charged to the goalie coming OUT
   (it's the last goal he let in), the same way the score sheet tallies it.
   ========================================= */

const GOALIE_STATS_PERIOD_ORDER = ["1", "2", "3", "OT", "SO"];

// Periods with a running clock -- the ones a goalie can come out in. A
// shootout has no clock, so it's never a "came out" period.
const GOALIE_CLOCK_PERIODS = ["1", "2", "3", "OT"];

// Regulation periods are always 20 minutes per the constitution. OT is a
// 10-minute sudden-death period in the normal case; a championship
// game's OT runs a full 20 minutes instead (see overtimeLengthSeconds).
const REGULATION_PERIOD_SECONDS = 1200;
const REGULATION_GAME_SECONDS = 3600;
const DEFAULT_OT_SECONDS = 600;

// How long a game's OT period was. Normally 10 minutes; if anything in
// that OT (a goal, or a goalie coming out) was recorded with more than
// 10:00 on the clock, it must have been a 20-minute championship OT.
function overtimeLengthSeconds(gameGoals, gameGoalieRows) {
    const readings = [];
    (gameGoals || []).forEach(goal => {
        if (goal.period === "OT") readings.push(parseClockToSeconds(goal.game_time));
    });
    (gameGoalieRows || []).forEach(row => {
        if (row.period === "OT") readings.push(parseClockToSeconds(row.time_out));
    });
    return readings.some(secs => secs != null && secs > DEFAULT_OT_SECONDS)
        ? REGULATION_PERIOD_SECONDS
        : DEFAULT_OT_SECONDS;
}

// Converts a period + clock reading into seconds elapsed since the
// opening faceoff. The clock counts DOWN within a period, so 9:48 left in
// the 2nd is 20:00 (all of the 1st) + 10:12 = 30:12 into the game.
// Returns null if the period has no running clock or the time is unknown.
function gameElapsedSeconds(period, clockSeconds, otSeconds) {
    const index = GOALIE_CLOCK_PERIODS.indexOf(period);
    if (index === -1 || clockSeconds == null) return null;

    const isOT = period === "OT";
    const length = isOT ? otSeconds : REGULATION_PERIOD_SECONDS;
    const start = isOT ? REGULATION_GAME_SECONDS : index * REGULATION_PERIOD_SECONDS;
    return start + (length - Math.min(clockSeconds, length));
}

// Where the game ended on the running clock. Regulation always runs its
// full 60 minutes. OT is sudden death, so it ends the instant somebody
// scores (that goal's own recorded time); an OT with no timed goal ran
// its full length. Shootouts have no ice time, so they add nothing.
function gameEndElapsedSeconds(gameGoals, gameGoalieRows, otSeconds) {
    // This league has no overtime in the regular season: a tie goes
    // straight to the shootout, which adds no ice time. Only a game with
    // something actually recorded in an OT period (a championship OT)
    // runs past 60 minutes.
    const playedOT =
        (gameGoals || []).some(goal => goal.period === "OT") ||
        (gameGoalieRows || []).some(row => row.period === "OT");
    if (!playedOT) return REGULATION_GAME_SECONDS;

    const otGoal = (gameGoals || []).find(goal => goal.period === "OT");
    const secs = otGoal ? parseClockToSeconds(otGoal.game_time) : null;
    return secs != null
        ? gameElapsedSeconds("OT", secs, otSeconds)
        : REGULATION_GAME_SECONDS + otSeconds;
}

// Turns ONE team's goalie rows for ONE game into the order they played,
// as [{ goalieId, start, end, row }] with start/end in elapsed seconds.
// Each row needs { goalie_id, period, time_out } -- the period and clock
// time that goalie came out (both blank for the goalie who finished).
//
// The first goalie starts at the opening faceoff; each one after starts
// when the one before came out. The last goalie in the list always runs
// to the end of the game, whether or not a time was recorded for him.
function buildGoalieTimeline(rows, otSeconds) {
    const stints = (rows || []).map((row, index) => ({
        row,
        index,
        goalieId: row.goalie_id,
        end: gameElapsedSeconds(row.period, parseClockToSeconds(row.time_out), otSeconds)
    }));

    // Earliest "came out" first; a goalie with no time recorded never came
    // out, so he goes last. Ties keep the order the rows were given in.
    stints.sort((a, b) => {
        const aEnd = a.end == null ? Infinity : a.end;
        const bEnd = b.end == null ? Infinity : b.end;
        if (aEnd !== bEnd) return aEnd - bEnd;
        return a.index - b.index;
    });

    let start = 0;
    stints.forEach((stint, i) => {
        stint.start = start;
        if (stint.end == null || i === stints.length - 1) stint.end = Infinity;
        start = stint.end;
    });

    return stints;
}

// Where a goal falls on the game's running clock. A goal with no usable
// time is placed just after the start of its period, so it's charged to
// whoever was in net when that period began. Shootout goals come after
// everything else, so they land on the goalie who finished the game.
function goalElapsedSeconds(goal, otSeconds) {
    if (goal.period === "SO") return Infinity;

    const index = GOALIE_CLOCK_PERIODS.indexOf(goal.period);
    if (index === -1) return 0.5;

    const elapsed = gameElapsedSeconds(goal.period, parseClockToSeconds(goal.game_time), otSeconds);
    if (elapsed != null) return elapsed;

    const periodStart = goal.period === "OT" ? REGULATION_GAME_SECONDS : index * REGULATION_PERIOD_SECONDS;
    return periodStart + 0.5;
}

// Which goalie was in net at a given point on the running clock. The
// comparison is "at or before the time he came out", which is what
// charges a goal at the exact change time to the goalie coming out.
function goalieStintAt(timeline, elapsed) {
    if (!timeline.length) return null;
    return timeline.find(stint => elapsed <= stint.end) || timeline[timeline.length - 1];
}

// Goals against for each of one team's goalie rows in one game, as a
// Map of row -> count. Shared by the stats below and by Admin's Enter
// Game Results screen, which shows the tally beside each goalie so it
// can be checked against the "Goals" box on the paper score sheet.
function goalsAgainstByGoalieRow(rows, opponentGoals, otSeconds) {
    const timeline = buildGoalieTimeline(rows, otSeconds);
    const counts = new Map(timeline.map(stint => [stint.row, 0]));

    (opponentGoals || []).forEach(goal => {
        const stint = goalieStintAt(timeline, goalElapsedSeconds(goal, otSeconds));
        if (stint) counts.set(stint.row, counts.get(stint.row) + 1);
    });

    return counts;
}

// Works out every goalie's season numbers from the raw goalie rows and
// goals (all games). Kept separate from the Supabase fetch below so the
// arithmetic can be checked on its own.
//
// Ice time is real clock time, not whole periods: a goalie who starts and
// comes out at 9:48 of the 2nd is credited with 30:12, and the goalie who
// replaces him with the other 29:48.
function buildGoalieStats(goalieRows, goals) {
    const rowsByGame = {};
    (goalieRows || []).forEach(row => {
        if (!rowsByGame[row.game_id]) rowsByGame[row.game_id] = [];
        rowsByGame[row.game_id].push(row);
    });

    const goalsByGame = {};
    (goals || []).forEach(goal => {
        if (!goalsByGame[goal.game_id]) goalsByGame[goal.game_id] = [];
        goalsByGame[goal.game_id].push(goal);
    });

    const stats = {};
    function statsFor(goalieId) {
        if (!stats[goalieId]) {
            stats[goalieId] = {
                goalieId, games: new Set(), periodsPlayed: new Set(),
                ga: 0, gaTimed: 0, secondsPlayed: 0, perGame: {}, perGameSeconds: {},
                soW: 0, soL: 0, soGA: 0, perGameSO: {}
            };
        }
        return stats[goalieId];
    }

    Object.keys(rowsByGame).forEach(gameId => {
        const gameRows = rowsByGame[gameId];
        const gameGoals = goalsByGame[gameId] || [];
        const otSeconds = overtimeLengthSeconds(gameGoals, gameRows);
        const gameEnd = gameEndElapsedSeconds(gameGoals, gameRows, otSeconds);

        const teamIds = [...new Set(gameRows.map(row => String(row.team_id)))];

        teamIds.forEach(teamId => {
            const timeline = buildGoalieTimeline(
                gameRows.filter(row => String(row.team_id) === teamId),
                otSeconds
            );

            timeline.forEach(stint => {
                const s = statsFor(stint.goalieId);
                s.games.add(gameId);
                if (s.perGame[gameId] == null) s.perGame[gameId] = 0;
                if (s.perGameSeconds[gameId] == null) s.perGameSeconds[gameId] = 0;

                const from = Math.min(stint.start, gameEnd);
                const to = Math.min(stint.end, gameEnd);
                const seconds = Math.max(0, to - from);
                s.secondsPlayed += seconds;
                s.perGameSeconds[gameId] += seconds;

                GOALIE_CLOCK_PERIODS.forEach((period, index) => {
                    const periodStart = period === "OT" ? REGULATION_GAME_SECONDS : index * REGULATION_PERIOD_SECONDS;
                    const periodEnd = period === "OT" ? gameEnd : periodStart + REGULATION_PERIOD_SECONDS;
                    if (Math.min(to, periodEnd) - Math.max(from, periodStart) > 0) {
                        s.periodsPlayed.add(`${gameId}|${period}`);
                    }
                });
            });

            // Every goal the OTHER team scored in the game itself went in
            // against whichever of this team's goalies was in net then.
            gameGoals
                .filter(goal => String(goal.team_id) !== teamId && goal.period !== "SO")
                .forEach(goal => {
                    const stint = goalieStintAt(timeline, goalElapsedSeconds(goal, otSeconds));
                    if (!stint) return;
                    const s = statsFor(stint.goalieId);
                    s.ga++;
                    s.gaTimed++;
                    s.perGame[gameId] = (s.perGame[gameId] || 0) + 1;
                });

            // The shootout is kept apart from the game: no ice time, and its
            // goals aren't goals against. The goalie in net at the end
            // takes the shootout win or loss, and any shootout goals
            // scored on him are counted on their own.
            const shootout = gameGoals.filter(goal => goal.period === "SO");
            if (shootout.length && timeline.length) {
                const last = statsFor(timeline[timeline.length - 1].goalieId);
                const against = shootout.filter(goal => String(goal.team_id) !== teamId).length;
                const scored = shootout.length - against;
                const won = scored > against;
                if (won) last.soW++; else last.soL++;
                last.soGA += against;
                last.perGameSO[gameId] = { result: won ? "W" : "L", ga: against };
            }
        });
    });

    return stats;
}

// Computes goals-against for every goalie who has appeared in a game,
// keyed by player id -- shared by the Leaders page, the Teams page
// roster, and a player's own game log. Cached for the life of the page
// since none of these pages need it to update live.
let GOALIE_STATS_CACHE = null;

async function computeGoalieStats() {
    if (GOALIE_STATS_CACHE) return GOALIE_STATS_CACHE;

    const [{ data: goalieRows, error: goalieRowsError }, { data: goals, error: goalsError }] = await Promise.all([
        supabaseClient.from("game_goalie_periods").select("id, game_id, team_id, goalie_id, period, time_out").order("id"),
        supabaseClient.from("game_goals").select("game_id, team_id, period, game_time")
    ]);

    if (goalieRowsError || goalsError) {
        console.error("Error loading goalie stats:", goalieRowsError || goalsError);
        return null;
    }

    GOALIE_STATS_CACHE = buildGoalieStats(goalieRows || [], goals || []);
    return GOALIE_STATS_CACHE;
}

// GAA (goals-against average) is the standard hockey rate stat: goals
// against per 60 minutes of actual ice time, not per game or per period.
function computeGaa(goalsAgainst, secondsPlayed) {
    return secondsPlayed > 0 ? (goalsAgainst * 3600) / secondsPlayed : 0;
}

// Turns the raw computeGoalieStats() map into display-ready rows (one
// per goalie, sorted best GAA first) for the Leaders page and the
// Teams page roster.
function goalieStatsRows(stats) {
    return Object.values(stats)
        .map(s => {
            const player = PLAYERS.find(p => String(p.id) === String(s.goalieId));
            if (!player) return null;
            const team = TEAMS.find(t => t.code === player.team);
            return {
                player,
                team,
                gp: s.games.size,
                periodsPlayed: s.periodsPlayed.size,
                minutesPlayed: s.secondsPlayed / 60,
                ga: s.ga,
                gaa: computeGaa(s.gaTimed, s.secondsPlayed)
            };
        })
        .filter(row => row !== null)
        .sort((a, b) => {
            if (a.gaa !== b.gaa) return a.gaa - b.gaa;
            return (a.player.last || "").localeCompare(b.player.last || "");
        });
}

// "W" / "L (1 GA)" -- a goalie's shootout in one game, or "" if none.
function goalieShootoutLabel(so) {
    if (!so) return "";
    return so.result + (so.ga ? ` (${so.ga} GA)` : "");
}

// "1-0" -- a goalie's shootout record, or "" if he's never been in one.
function goalieShootoutRecord(s) {
    return s && (s.soW || s.soL) ? `${s.soW}-${s.soL}` : "";
}

// One goalie's season, game by game (oldest first): time in net, goals
// against in the game, and the shootout kept separate. Shared by the
// Leaders expansion and the player page.
function goalieGameLogTableHtml(player, s) {
    const gameLookup = {};
    SCHEDULE.forEach(g => { gameLookup[String(g.id)] = g; });
    const games = s
        ? Object.keys(s.perGameSeconds).map(id => ({
              game: gameLookup[id],
              ga: s.perGame[id] || 0,
              seconds: s.perGameSeconds[id] || 0,
              so: s.perGameSO[id]
          })).filter(r => r.game)
        : [];
    if (!games.length) return `<p class="roster-empty">No games recorded yet this season.</p>`;
    games.sort((a, b) => `${a.game.date} ${a.game.time || ""}`.localeCompare(`${b.game.date} ${b.game.time || ""}`));

    const rows = games.map(row => {
        const home = row.game.home === player.team;
        const opponent = `${home ? "vs" : "@"} ${teamName(home ? row.game.away : row.game.home)}`;
        const mine = home ? row.game.homeScore : row.game.awayScore;
        const theirs = home ? row.game.awayScore : row.game.homeScore;
        const result = (row.game.status === "final" && mine != null && theirs != null)
            ? `${mine > theirs ? "W" : "L"} ${mine}-${theirs}${row.so || row.game.wentOT ? " SO" : ""}` : "";
        return `
            <tr>
                <td>${formatDateShort(row.game.date)}</td>
                <td>${opponent}</td>
                <td>${result}</td>
                <td>${formatSecondsAsClock(row.seconds)}</td>
                <td><strong>${row.ga}</strong></td>
                <td>${goalieShootoutLabel(row.so) || "—"}</td>
            </tr>
        `;
    }).join("");

    return `
        <div class="table-wrapper">
            <table class="standings-table game-log-table">
                <thead><tr><th>Date</th><th>Opponent</th><th>Result</th><th>Time in net</th><th>GA</th><th>Shootout</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
        <p class="game-log-note">GA and time in net are for the game itself. A shootout is kept separate: it adds no time, and goals scored in it aren't goals against.</p>
    `;
}

async function renderGoalieStats() {
    const table = document.getElementById("goalies-table");
    if (!table) return;

    const stats = await computeGoalieStats();
    if (!stats) {
        table.innerHTML = `<tr><td colspan="8">Unable to load goalie stats right now.</td></tr>`;
        return;
    }

    const rows = goalieStatsRows(stats);

    if (!rows.length) {
        table.innerHTML = `<tr><td colspan="8">No goalie appearances have been recorded yet this season.</td></tr>`;
        return;
    }

    // Each goalie row toggles a detail row under it with his game log,
    // the same as the skaters.
    table.innerHTML = rows.map(row => `
        <tr class="clickable-row leader-row" data-goalie="${row.player.id}" tabindex="0" aria-expanded="false">
            <td>${row.player.number != null ? "#" + row.player.number : "—"}</td>
            <td><span class="leader-chevron">▸</span> ${row.player.last}, ${row.player.first}${playerNicknameHtml(row.player)}</td>
            <td>${row.team ? row.team.name : ""}</td>
            <td>${row.gp}</td>
            <td>${row.minutesPlayed.toFixed(1)}</td>
            <td>${row.ga}</td>
            <td><strong>${row.gaa.toFixed(2)}</strong></td>
            <td>${goalieShootoutRecord(stats[row.player.id])}</td>
        </tr>
        <tr class="leader-detail-row" data-detail-for="${row.player.id}" hidden>
            <td colspan="8"></td>
        </tr>
    `).join("");

    function toggle(rowEl) {
        const playerId = rowEl.dataset.goalie;
        const detail = table.querySelector(`tr[data-detail-for="${playerId}"]`);
        if (!detail) return;
        const opening = detail.hidden;

        if (opening && !detail.dataset.built) {
            const player = PLAYERS.find(p => String(p.id) === String(playerId));
            detail.firstElementChild.innerHTML = `
                <div class="leader-detail">
                    ${goalieGameLogTableHtml(player, stats[playerId])}
                    <a class="link-button" href="players.html?player=${playerId}">Full player page →</a>
                </div>
            `;
            detail.dataset.built = "1";
        }

        detail.hidden = !opening;
        rowEl.setAttribute("aria-expanded", String(opening));
        rowEl.classList.toggle("expanded", opening);
    }

    table.querySelectorAll(".leader-row").forEach(rowEl => {
        rowEl.addEventListener("click", () => toggle(rowEl));
        rowEl.addEventListener("keydown", e => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(rowEl); }
        });
    });
}


/* =========================================
   NAV — LOGIN / LOGOUT / ADMIN LINK
   ========================================= */

async function setupAuthNav() {
    const slot = document.getElementById("nav-auth-slot");
    if (!slot) return;

    const {
        data: { session }
    } = await supabaseClient.auth.getSession();

    if (!session) {
        // Just the link goes in the nav. The dropdown itself is built
        // separately, attached to <body> (see setupLoginDropdown()) so
        // its size can never push the header/nav layout around.
        slot.innerHTML = `<a href="#" id="nav-login-link">Login</a>`;

        setupLoginDropdown();
        return;
    }

    let isAdmin = false;
    let isTimekeeper = false;

    const { data: profile } = await supabaseClient
        .from("profiles")
        .select("is_admin, is_timekeeper")
        .eq("id", session.user.id)
        .single();

    if (profile && profile.is_admin) {
        isAdmin = true;
    }

    // The Score Sheet goes by its own role, not by admin.
    if (profile && profile.is_timekeeper) {
        isTimekeeper = true;
    }

    slot.innerHTML = `
        ${isTimekeeper ? `<a href="sheet.html">Score Sheet</a>` : ""}
        ${isAdmin ? `<a href="admin.html">Admin</a>` : ""}
        <a href="#" id="nav-logout-link">Logout</a>
    `;

    document.getElementById("nav-logout-link").addEventListener("click", function(event) {
        event.preventDefault();
        logout();
    });
}


/* =========================================
   LOGIN DROPDOWN (pop-out login modal)
   ========================================= */

function setupLoginDropdown() {
    const loginLink = document.getElementById("nav-login-link");
    if (!loginLink) return;

    // The dropdown is built once and attached directly to <body>, not
    // nested inside the header/nav. That way its content can NEVER
    // affect the header's height or push the page layout around --
    // it's always positioned with fixed pixel coordinates computed
    // from the Login link's own position, recalculated every time it
    // opens (and on resize), instead of depending on CSS positioning
    // context or load order.
    let dropdown = document.getElementById("login-dropdown");

    if (!dropdown) {
        dropdown = document.createElement("div");
        dropdown.id = "login-dropdown";
        dropdown.className = "login-dropdown";
        dropdown.hidden = true;
        dropdown.innerHTML = `
            <div class="login-card login-card-compact">

                <div id="nav-login-view">
                    <h3>Member Login</h3>

                    <form id="nav-login-form">
                        <label for="nav-login-email">Email</label>
                        <input type="email" id="nav-login-email" required autocomplete="email">

                        <label for="nav-login-password">Password</label>
                        <input type="password" id="nav-login-password" required autocomplete="current-password">

                        <button type="submit" class="btn btn-primary">Login</button>
                    </form>

                    <p id="nav-login-message"></p>

                    <a href="#" id="nav-forgot-link" class="login-dropdown-link">Forgot password?</a>
                </div>

                <div id="nav-forgot-view" hidden>
                    <h3>Reset Password</h3>
                    <p>Enter your email and we'll send you a link to reset your password.</p>

                    <form id="nav-forgot-form">
                        <label for="nav-forgot-email">Email</label>
                        <input type="email" id="nav-forgot-email" required autocomplete="email">

                        <button type="submit" class="btn btn-primary">Send Reset Link</button>
                    </form>

                    <p id="nav-forgot-message"></p>

                    <a href="#" id="nav-back-to-login-link" class="login-dropdown-link">Back to login</a>
                </div>

            </div>
        `;
        document.body.appendChild(dropdown);
    }

    const loginView = document.getElementById("nav-login-view");
    const forgotView = document.getElementById("nav-forgot-view");

    const loginForm = document.getElementById("nav-login-form");
    const forgotForm = document.getElementById("nav-forgot-form");

    const loginMessage = document.getElementById("nav-login-message");
    const forgotMessage = document.getElementById("nav-forgot-message");

    function positionDropdown() {
        const rect = loginLink.getBoundingClientRect();
        const width = Math.min(320, window.innerWidth - 24);

        let left = rect.right - width;
        if (left < 12) left = 12;
        if (left + width > window.innerWidth - 12) {
            left = window.innerWidth - 12 - width;
        }

        dropdown.style.position = "fixed";
        dropdown.style.top = (rect.bottom + 10) + "px";
        dropdown.style.left = left + "px";
        dropdown.style.width = width + "px";
    }

    function openDropdown() {
        positionDropdown();
        dropdown.hidden = false;
    }

    function closeDropdown() {
        dropdown.hidden = true;
        loginView.hidden = false;
        forgotView.hidden = true;
        loginMessage.textContent = "";
        forgotMessage.textContent = "";
    }

    function toggleDropdown() {
        if (dropdown.hidden) {
            openDropdown();
        } else {
            closeDropdown();
        }
    }

    loginLink.addEventListener("click", function(event) {
        event.preventDefault();
        event.stopPropagation();
        toggleDropdown();
    });

    // Close when clicking anywhere outside the dropdown (or the link).
    document.addEventListener("click", function(event) {
        if (!dropdown.contains(event.target) && event.target !== loginLink) {
            closeDropdown();
        }
    });

    // Don't let clicks inside the dropdown bubble up and close it.
    dropdown.addEventListener("click", function(event) {
        event.stopPropagation();
    });

    // Keep it anchored to the Login link if the window is resized while open.
    window.addEventListener("resize", function() {
        if (!dropdown.hidden) positionDropdown();
    });

    document.getElementById("nav-forgot-link").addEventListener("click", function(event) {
        event.preventDefault();
        loginView.hidden = true;
        forgotView.hidden = false;
        loginMessage.textContent = "";
    });

    document.getElementById("nav-back-to-login-link").addEventListener("click", function(event) {
        event.preventDefault();
        forgotView.hidden = true;
        loginView.hidden = false;
        forgotMessage.textContent = "";
    });

    loginForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        const email = document.getElementById("nav-login-email").value.trim();
        const password = document.getElementById("nav-login-password").value;

        loginMessage.textContent = "Logging in...";

        const { error } = await supabaseClient.auth.signInWithPassword({
            email: email,
            password: password
        });

        if (error) {
            console.error(error);
            loginMessage.textContent = "Login failed. Please check your email and password.";
            return;
        }

        loginMessage.textContent = "Success! Redirecting...";

        // If checkLogin() sent us here from a gated page, send the visitor
        // back there now that they're signed in. Otherwise just reload this
        // page (minus the ?login=1 flag) so the nav reflects the new session.
        const params = new URLSearchParams(window.location.search);
        const requestedRedirect = params.get("redirect");

        // Only ever redirect to one of our own bare .html filenames --
        // never to an absolute URL or path someone crafted in the query string.
        const redirectTo =
            requestedRedirect && /^[a-zA-Z0-9_-]+\.html$/.test(requestedRedirect)
                ? requestedRedirect
                : null;

        if (redirectTo) {
            window.location.href = redirectTo;
        } else {
            const url = new URL(window.location.href);
            url.searchParams.delete("login");
            url.searchParams.delete("redirect");
            window.location.href = url.toString();
        }
    });

    forgotForm.addEventListener("submit", async function(event) {
        event.preventDefault();

        const email = document.getElementById("nav-forgot-email").value.trim();

        forgotMessage.textContent = "Sending reset email...";

        const { error } = await supabaseClient.auth.resetPasswordForEmail(email);

        if (error) {
            console.error(error);
            forgotMessage.textContent = "There was a problem sending the reset email.";
            return;
        }

        forgotMessage.textContent = "Check your email for a password reset link.";
    });

    // If we were sent here by checkLogin() (index.html?login=1), open the
    // dropdown automatically so the visitor isn't left guessing.
    if (new URLSearchParams(window.location.search).get("login") === "1") {
        openDropdown();
    }
}


/* =========================================
   PAGE TABS (reusable tab strip, e.g. Leaders' Skaters/Goalies)
   ========================================= */

function setupPageTabs(tabsSelector, panelIdPrefix) {
    const container = document.querySelector(tabsSelector);
    if (!container) return;

    container.querySelectorAll(".page-tab").forEach(btn => {
        btn.addEventListener("click", () => {
            container.querySelectorAll(".page-tab").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");

            document.querySelectorAll(`[id^="${panelIdPrefix}-"]`).forEach(panel => panel.classList.remove("active"));
            const panel = document.getElementById(`${panelIdPrefix}-${btn.dataset.tab}`);
            if (panel) panel.classList.add("active");
        });
    });
}


/* =========================================
   MOBILE NAV TOGGLE
   ========================================= */

function setupMobileNav() {
    const toggle = document.getElementById("nav-toggle");
    const nav = document.getElementById("site-nav");
    if (!toggle || !nav) return;

    toggle.addEventListener("click", () => {
        const isOpen = nav.classList.toggle("open");
        toggle.classList.toggle("open", isOpen);
        toggle.setAttribute("aria-expanded", isOpen ? "true" : "false");
    });

    // Close the menu automatically once a link is tapped
    nav.querySelectorAll("a").forEach(link => {
        link.addEventListener("click", () => {
            nav.classList.remove("open");
            toggle.classList.remove("open");
            toggle.setAttribute("aria-expanded", "false");
        });
    });
}


/* =========================================
   HOME PAGE: THE RINKSIDE REPORT FOR THE LATEST GAME DAY

   A strip just above the latest results with that night's recap
   (recaps/recaps.json -- see js/recaps.js): press play right there, or
   go and read along. It only shows when there IS a recap for the game
   day on screen and it's been published (a "draft" is passed over), so
   it never sits on top of a different night's scores.

   The results box is redrawn whenever a score changes; the strip is only
   redrawn when the recap it shows changes, so a recap that's playing
   isn't cut off.
   ========================================= */

let HOME_RECAPS = null;        // recaps.json, once it's been read
let HOME_RECAP_WANTED = null;  // the game date the strip is for

async function loadHomeRecaps() {
    try {
        const response = await fetch("recaps/recaps.json", { cache: "no-store" });
        if (!response.ok) throw new Error("HTTP " + response.status);
        HOME_RECAPS = await response.json();
    } catch (error) {
        console.error("Could not load the recaps:", error);
        HOME_RECAPS = { recaps: [] };
    }

    renderHomeRecap(HOME_RECAP_WANTED);
}

function renderHomeRecap(date) {
    const element = document.getElementById("home-recap");
    if (!element) return;

    HOME_RECAP_WANTED = date;
    if (!HOME_RECAPS) return;   // still on its way; loadHomeRecaps() calls back

    const recap = date
        ? (HOME_RECAPS.recaps || []).find(entry => entry.date === date && !entry.draft)
        : null;

    const key = recap ? `${recap.date}|${recap.audio}|${recap.title}` : "";
    if (element.dataset.recap === key) return;
    element.dataset.recap = key;

    if (!recap) {
        element.hidden = true;
        element.innerHTML = "";
        return;
    }

    const esc = value => String(value == null ? "" : value)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const show = HOME_RECAPS.show || "Rinkside Report";
    const host = HOME_RECAPS.host || "Arnie Jordan";

    // A small bar that links to the full report (Arnie on camera) on the
    // Recaps page; the home page doesn't play it itself.
    const face = recap.moustache ? "recaps/arnie/scene/face-movember.jpg" : "recaps/arnie/scene/face.jpg";
    element.innerHTML = `
        <a class="home-recap-bar" href="recaps.html?date=${esc(recap.date)}">
            <img class="home-recap-face" src="${face}" alt="" width="56" height="56">
            <span class="home-recap-words">
                <span class="home-recap-date">${esc(host)}'s ${esc(show)}</span>
                <strong>${esc(recap.title)}</strong>
            </span>
            <span class="home-recap-go">&#9654; Watch or listen</span>
        </a>
    `;
    element.hidden = false;
}


/* =========================================
   START WEBSITE
   ========================================= */

document.addEventListener("DOMContentLoaded", async () => {

    // setupMobileNav() and setupAuthNav() are now kicked off by
    // js/header.js once it has fetched and injected the shared
    // header partial -- calling them here would be a no-op anyway
    // since the header elements wouldn't exist in the DOM yet.

    // The recaps file doesn't need the league data, so it's fetched alongside it.
    if (document.getElementById("home-recap")) loadHomeRecaps();

    const loaded = await loadLeagueData();

    if (!loaded) {
        console.error("Could not load JOHL data from Supabase.");
        return;
    }

    renderNextGame();
    renderTeamsPage();
    setupScheduleFilters();
    renderPlayers();
    setupPlayerFilters();
    renderStandings();
    renderSponsors();
    renderLeaders();
    renderGoalieStats();

    // Live updates: whenever a game is added/edited/deleted (e.g. an admin
    // saving a score from the admin panel), Supabase pushes the change here
    // in real time. Re-render whatever's currently on screen so the Home
    // "next game" box, the Schedule page and Standings all stay current
    // without anyone needing to refresh.
    checkGameHorns();   // just notes where each game stands now
    subscribeToGameUpdates(() => {
        checkGameHorns();
        renderNextGame();
        renderSchedule(currentScheduleFilter);
        renderStandings();
    });

});
