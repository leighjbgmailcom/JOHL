/* =========================================
   JORDAN OLDTIMERS HOCKEY LEAGUE
   SCORE SHEET — the timekeeper's paper-style entry screen

   Same job as live.html (goals, penalties, goalies and who was on the
   ice, written straight to Supabase as they happen), laid out like the
   pre-printed paper game sheet:

     Visitors on the left, Home on the right. For each team, top to bottom:
       - the roster (# / last name / first name, goalies at the bottom),
         ticked off in the margin as players show up
       - beside it, the goalie box (Goals / Time for each goalie, with a
         "+" for any extra goalie change) and the other team's score by
         period
       - Penalties:  Per. | Player | OFF | ON | S/W
       - Goals:      Per  | Player | Time | Goal | Assist | Assist
     (The paper also has a # column in Penalties; here the Player box
     already carries the number, so it's left out. Each box starts with
     a few lines and has a button to add more.)

   Nothing here has a Save button. A line is saved the moment it has
   its period, its player and its time (and, for a penalty, its S/W),
   and saved again every time it's changed. The games table is subscribed to by every visitor's
   Home/Schedule/Standings page, so the score updates for them too.

   Shared helpers (clock parsing, the goalie maths, the infraction list)
   come from js/app.js, loaded before this file.

   Everything about a game is read and written through sheetDb() (see
   js/sheet-practice.js, also loaded before this file): the league
   database on the real sheet, a throwaway copy in the page's memory on
   the practice one (sheet.html?practice).
   ========================================= */

// Visitors on the left, Home on the right -- the order on the paper sheet.
const SHEET_SIDES = ["away", "home"];
const SHEET_SIDE_TITLE = { away: "Visitors", home: "Home" };
const SHEET_SIDE_LETTER = { away: "V", home: "H" };
const SHEET_SIDE_SHORT = { away: "Visitor", home: "Home" };
const SHEET_PERIODS = ["1", "2", "3", "OT", "SO"];
const SHEET_ROW_KINDS = ["pen", "goal"];

// How many lines each box starts with. "+ Add penalty" / "+ Add goal"
// under the box adds another whenever they run out.
const SHEET_LINES = { pen: 3, goal: 8 };

// Penalty lengths, per the constitution (run time).
const SHEET_PENALTY_LENGTHS = [
    { minutes: 3, label: "Minor · 3 min" },
    { minutes: 7, label: "Major · 7 min" }
];
const SHEET_DEFAULT_PENALTY_MINUTES = 3;

// The paper has no period beside a goalie's time: goalies split the game,
// so the change is in the 2nd unless it's changed on the line.
const SHEET_DEFAULT_GOALIE_OUT_PERIOD = "2";
const SHEET_PERIOD_ORDINAL = { "1": "1st", "2": "2nd", "3": "3rd", "OT": "OT" };

let SHEET_GAMES = [];
let SHEET_REFEREES = [];     // the league's refs, for the two ref drop-downs
let sheetGame = null;
let sheetRows = null;        // { goal: { home: [], away: [] }, pen: {...} }
let sheetGoalies = null;     // { home: { lines, dbRows, ... }, away: {...} }
let sheetAttendance = null;  // { home: Set(playerId), away: Set(playerId) }
let sheetKeySeq = 0;
let sheetPendingSaves = 0;
let sheetScoreChain = Promise.resolve();
let sheetActiveSide = "away"; // which team is showing on a phone-width screen


/* =========================================
   ACCESS CONTROL

   The Score Sheet is for timekeepers: anyone whose profile has
   is_timekeeper set (see supabase-migrations/004_timekeeper_role.sql).
   Being an admin isn't enough on its own. The database enforces the
   same thing -- this just keeps everyone else off the page.
   ========================================= */

async function requireSheetTimekeeper() {
    const {
        data: { session }
    } = await supabaseClient.auth.getSession();

    if (!session) {
        window.location.href = "index.html?login=1&redirect=sheet.html";
        return false;
    }

    const { data: profile, error } = await supabaseClient
        .from("profiles")
        .select("is_timekeeper")
        .eq("id", session.user.id)
        .single();

    if (error || !profile || !profile.is_timekeeper) {
        window.location.href = "index.html";
        return false;
    }

    return true;
}


/* =========================================
   HELPERS
   ========================================= */

function sheetEsc(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function sheetOtherSide(side) {
    return side === "home" ? "away" : "home";
}

function sheetSideTeamId(game, side) {
    return side === "away" ? game.away_team_id : game.home_team_id;
}

function sheetTeamId(side) {
    return sheetSideTeamId(sheetGame, side);
}

function sheetTeam(side) {
    return TEAMS.find(t => String(t.id) === String(sheetTeamId(side))) || null;
}

function sheetTeamName(side) {
    const team = sheetTeam(side);
    return team ? team.name : "TBD";
}

function sheetSideForTeamId(teamId) {
    return String(teamId) === String(sheetGame.away_team_id) ? "away" : "home";
}

function sheetByName(a, b) {
    return a.last.localeCompare(b.last) || a.first.localeCompare(b.first);
}

// One team's roster the way it's printed on the sheet: alphabetical by
// last name.
// Sweater-number order, the way the timekeeper looks a player up: lowest
// number first, anyone without a number at the end by name. (The printed
// roster still puts the goalies below the skaters.)
function sheetByNumber(a, b) {
    if (a.number != null && b.number != null) return a.number - b.number || sheetByName(a, b);
    if (a.number != null) return -1;
    if (b.number != null) return 1;
    return sheetByName(a, b);
}

function sheetRoster(side) {
    const team = sheetTeam(side);
    if (!team) return [];
    return PLAYERS.filter(p => p.team === team.code).sort(sheetByNumber);
}

function sheetPlayer(id) {
    if (id == null || id === "") return null;
    return PLAYERS.find(p => String(p.id) === String(id)) || null;
}

// What a picked player shows as in a number box: his sweater number (or
// his last name, if he hasn't got one).
function sheetNumberOf(playerId) {
    const player = sheetPlayer(playerId);
    if (!player) return "";
    return player.number != null ? String(player.number) : player.last;
}

// A time is picked in two rolls, minutes (0-20) and seconds (00-59),
// so there's nothing to mis-type. These split a saved "9:05" into its
// two parts and put them back together.
function sheetSplitClock(text) {
    const seconds = parseClockToSeconds(text);
    if (seconds == null || seconds > REGULATION_PERIOD_SECONDS) return { min: null, sec: null };
    return { min: String(Math.floor(seconds / 60)), sec: String(seconds % 60).padStart(2, "0") };
}

// Sets one roll of a time on a row or goalie line and works out the
// whole time from the two: null until both are picked. A period only has
// 20:00 on the clock, so 20 minutes always goes with 00 seconds.
function sheetSetClockPart(target, timeField, part, value) {
    target[part] = value === "" ? null : value;
    if (target.timeMin === "20" && target.timeSec != null) target.timeSec = "00";
    if (target.timeMin === "20" && part === "timeMin") target.timeSec = "00";

    target[timeField] = target.timeMin != null && target.timeSec != null
        ? `${target.timeMin}:${target.timeSec}`
        : null;
}

// Which roll of a half-picked time is still to do, or null.
function sheetClockMissing(target) {
    if (target.timeMin != null && target.timeSec == null) return "pick the seconds";
    if (target.timeMin == null && target.timeSec != null) return "pick the minutes";
    return null;
}

// "Game 3" on the paper is the third game of the night, not the week
// number -- so it's worked out from that night's start times.
function sheetGameSlot(game) {
    const sameNight = SCHEDULE
        .filter(g => g.date === game.game_date && !g.noGames)
        .sort((a, b) => (a.time || "").localeCompare(b.time || ""));
    // (The practice game is a copy; it sits in the slot of the game it copies.)
    const index = sameNight.findIndex(g => String(g.id) === String(game.practiceOf || game.id));
    return index === -1 ? null : index + 1;
}

// "October 4, 2026", as printed across the top of the sheet.
function sheetLongDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-CA", { month: "long", day: "numeric", year: "numeric" });
}

function sheetFindRow(kind, side, key) {
    return sheetRows[kind][side].find(row => String(row.key) === String(key)) || null;
}

function sheetRowEl(row) {
    return document.querySelector(`.gs-row[data-key="${row.key}"]`);
}

// Everything on the sheet as plain { period, game_time } goals and
// { period, time_out } goalie changes, for the shared OT-length check.
function sheetOvertimeSeconds(rows, goalies) {
    const goals = SHEET_SIDES.flatMap(side => rows.goal[side].map(row => ({ period: row.period, game_time: row.time })));
    const changes = SHEET_SIDES.flatMap(side => goalies[side].lines.map(line => ({ period: line.period, time_out: line.timeOut })));
    return overtimeLengthSeconds(goals, changes);
}


/* =========================================
   LINES ("rows") — one per goal or penalty

   Players are always picked from the team's list, never typed, so a row
   only ever holds player ids. Its time is held as the two rolls it's
   picked on (timeMin / timeSec) beside the whole time they make.
   ========================================= */

function sheetNewGoalRow(db) {
    return {
        key: ++sheetKeySeq,
        id: db ? db.id : null,
        period: db ? db.period : null,
        time: db ? normalizeClockText(db.game_time) : null,
        timeMin: db ? sheetSplitClock(db.game_time).min : null,
        timeSec: db ? sheetSplitClock(db.game_time).sec : null,
        gId: db ? db.scorer_id : null,
        a1Id: db ? db.assist1_id : null,
        a2Id: db ? db.assist2_id : null,
        touched: false,
        bad: {},
        failed: false,
        chain: Promise.resolve()
    };
}

function sheetNewPenRow(db) {
    return {
        key: ++sheetKeySeq,
        id: db ? db.id : null,
        period: db ? db.period : null,
        time: db ? normalizeClockText(db.game_time) : null,
        timeMin: db ? sheetSplitClock(db.game_time).min : null,
        timeSec: db ? sheetSplitClock(db.game_time).sec : null,
        playerId: db ? db.player_id : null,
        minutes: db ? db.minutes : null,
        // When he came back on, if the timekeeper wrote it in (back early
        // on a power-play goal, say). Empty means OFF plus the penalty length.
        timeOn: db ? normalizeClockText(db.time_on) : null,
        infraction: db ? (db.infraction || "").trim() || null : null,
        touched: false,
        bad: {},
        failed: false,
        chain: Promise.resolve()
    };
}

const SHEET_NEW_ROW = { goal: sheetNewGoalRow, pen: sheetNewPenRow };

// Does this line have anything written on it at all?
function sheetRowHasEntry(kind, row) {
    if (row.id) return true;
    if (row.time || row.timeMin != null || row.timeSec != null) return true;
    if (kind === "goal") return !!(row.gId || row.a1Id || row.a2Id);
    return !!(row.playerId || row.infraction);
}

// What a line still needs before it can be saved, in the timekeeper's
// words -- or null if it has everything. Once a line is started it has
// to have a period, a player and a time (and a penalty its S/W). Nothing is assumed: a goal in
// the wrong period, or at the wrong time, is charged to the wrong goalie.
function sheetRowMissing(kind, row) {
    const clock = sheetClockMissing(row);
    if (clock) return clock;

    if (!row.period) return "pick the period";
    if (kind === "goal" && !row.gId) return "pick who scored";
    if (kind === "pen" && !row.playerId) return "pick the player";

    // A shootout goal is the one thing with no time on the clock.
    if (!row.time && row.period !== "SO") return "pick the time";

    // ...and a penalty has to say what it was for.
    if (kind === "pen" && !row.infraction) return "pick the S/W (what the penalty was for)";

    return null;
}

// Is there enough on the line to save it?
function sheetRowIsComplete(kind, row) {
    if (Object.values(row.bad).some(Boolean)) return false;
    return !sheetRowMissing(kind, row);
}

// The order things happened in: by period, then by the clock counting
// down, with untimed entries at the end of their period.
function sheetChronological(a, b) {
    const pa = SHEET_PERIODS.indexOf(a.period);
    const pb = SHEET_PERIODS.indexOf(b.period);
    if (pa !== pb) return pa - pb;
    const sa = parseClockToSeconds(a.game_time);
    const sb = parseClockToSeconds(b.game_time);
    if (sa !== sb) return (sb == null ? -1 : sb) - (sa == null ? -1 : sa);
    return a.id - b.id;
}

// Tops a box up to the number of lines it starts with (after a line is
// erased, say). It never grows a box by itself: that's what the
// "+ Add" button under it is for.
function sheetPadRows(kind, side) {
    const rows = sheetRows[kind][side];
    let added = false;
    while (rows.length < SHEET_LINES[kind]) {
        rows.push(SHEET_NEW_ROW[kind](null));
        added = true;
    }
    return added;
}


/* =========================================
   GOALIES

   The paper prints each team's goalies by number with two boxes beside
   each: Goals and Time. The time is when that goalie CAME OUT, so the
   goalie with a time started and the one without finished.

   On the sheet that's one line per goalie, as printed:
     - a time (plus its period, the 2nd unless changed) = he came out then
     - his number circled, no time = he was in net at the end
   The "+" under the box adds a line for another goalie change, for the
   odd game where a goalie comes out more than once.

   From those lines the usual one-row-per-stint records are worked out
   for the database (game_goalie_periods), the same shape Admin and the
   Live Game screen write.
   ========================================= */

function sheetNewGoalieLine(goalieId, extra) {
    return { key: ++sheetKeySeq, goalieId, extra: !!extra, spare: false, played: false, mark: 0, period: null, timeOut: null, timeMin: null, timeSec: null };
}

// A spare: a goalie who isn't on this team's roster, playing this game
// for it. He gets a line in the box like a roster goalie's.
function sheetNewSpareLine(goalieId) {
    return Object.assign(sheetNewGoalieLine(goalieId, false), { spare: true });
}

function sheetSpareIsBlank(line) {
    return line.spare && !line.played && line.timeMin == null && line.timeSec == null;
}

// The stints, in the order they were played, that one team's goalie
// lines add up to: [{ goalie_id, period, time_out, line }], where `line`
// is the line on the sheet the stint's goals are shown against.
function sheetGoalieStints(lines, otSeconds) {
    const elapsed = line => gameElapsedSeconds(line.period, parseClockToSeconds(line.timeOut), otSeconds);

    const timed = lines
        .filter(line => line.goalieId && line.timeOut && line.period)
        .sort((a, b) => elapsed(a) - elapsed(b));
    const stillIn = lines
        .filter(line => line.goalieId && line.played && line.timeMin == null && line.timeSec == null)
        .sort((a, b) => a.mark - b.mark);

    const stints = timed.map(line => ({ goalie_id: line.goalieId, period: line.period, time_out: line.timeOut, line }));

    if (stillIn.length) {
        stillIn.forEach(line => stints.push({ goalie_id: line.goalieId, period: null, time_out: null, line }));
    } else if (timed.length) {
        // Somebody went in when the last goalie came out. With two goalies
        const lastOut = String(timed[timed.length - 1].goalieId);
        // it can only be the other one. (A spare who hasn't been marked as
        // playing doesn't count.)
        const others = [...new Set(lines.filter(line => line.goalieId && !sheetSpareIsBlank(line)).map(line => String(line.goalieId)))].filter(id => id !== lastOut);
        if (others.length === 1) {
            const line = lines.find(l => String(l.goalieId) === others[0]);
            stints.push({ goalie_id: line.goalieId, period: null, time_out: null, line });
        }
    }

    return stints;
}

function sheetSameStints(a, b) {
    return a.length === b.length && a.every((stint, i) =>
        String(stint.goalie_id) === String(b[i].goalie_id) &&
        (stint.period || null) === (b[i].period || null) &&
        (stint.time_out || null) === (b[i].time_out || null)
    );
}

// Builds one team's goalie box from its roster and whatever's already
// saved for the game.
function sheetBuildGoalieBox(side, dbRows, otSeconds) {
    const ordered = buildGoalieTimeline(dbRows.slice().sort((a, b) => a.id - b.id), otSeconds).map(stint => {
        const timeOut = normalizeClockText(stint.row.time_out);
        return {
            id: stint.row.id,
            goalie_id: stint.row.goalie_id,
            period: timeOut && GOALIE_CLOCK_PERIODS.includes(stint.row.period) ? stint.row.period : null,
            time_out: timeOut
        };
    });

    // The printed lines: one for each goalie on the roster.
    const lines = sheetRoster(side).filter(p => isGoaliePosition(p.position)).map(p => sheetNewGoalieLine(p.id, false));

    // ...and one for each spare who played this game.
    ordered.forEach(stint => {
        if (!lines.some(l => String(l.goalieId) === String(stint.goalie_id))) lines.push(sheetNewSpareLine(stint.goalie_id));
    });

    // A goalie's own printed line if it's still blank, otherwise an added one.
    const lineFor = goalieId => {
        const printed = lines.find(l => !l.extra && String(l.goalieId) === String(goalieId));
        if (printed && !printed.timeOut && !printed.played) return printed;
        const added = sheetNewGoalieLine(goalieId, true);
        lines.push(added);
        return added;
    };

    // Every time a goalie came out goes on a line...
    ordered.filter(stint => stint.time_out).forEach(stint => {
        const line = lineFor(stint.goalie_id);
        line.timeOut = stint.time_out;
        line.timeMin = sheetSplitClock(stint.time_out).min;
        line.timeSec = sheetSplitClock(stint.time_out).sec;
        line.period = stint.period;
    });

    // ...and whoever was in net at the end is circled -- unless the lines
    // already say so by themselves (the other goalie went back in).
    ordered.forEach((stint, index) => {
        if (stint.time_out) return;
        if (sheetSameStints(sheetGoalieStints(lines, otSeconds), ordered)) return;
        const line = lineFor(stint.goalie_id);
        line.played = true;
        line.mark = index + 1;
    });

    // Anything the box still can't show exactly is left alone for Admin
    // rather than being rewritten into something it wasn't.
    const readOnly = !sheetSameStints(sheetGoalieStints(lines, otSeconds), ordered);

    return { lines, dbRows: ordered, readOnly, failed: false, chain: Promise.resolve() };
}


/* =========================================
   LOAD GAME LIST
   ========================================= */

// The next 3 games coming up (plus any game that's live right now), the
// same short list as the Live Game screen -- and the last couple of days'
// finished games, so a sheet can be reopened to fix something after the
// game's been marked final.
async function loadSheetGames() {
    // Practice: the list is one game, a copy of the next one coming up.
    if (SHEET_PRACTICE && !(await sheetPracticeBuildGame())) {
        document.getElementById("sheet-empty").textContent = "Couldn't set up a practice game — there's nothing on the schedule to copy. Check the connection and reload.";
        return;
    }

    const { data, error } = await sheetDb()
        .from("games")
        .select("id, game_no, game_date, game_time, location, away_team_id, home_team_id, away_score, home_score, status, went_ot, no_games, referee_1_id, referee_2_id")
        .eq("no_games", false)
        .order("game_date", { ascending: true })
        .order("game_time", { ascending: true });

    if (error) {
        console.error("Error loading games:", error);
        return;
    }

    const today = todayISO();
    const recent = new Date();
    recent.setDate(recent.getDate() - 2);
    const recentIso = `${recent.getFullYear()}-${String(recent.getMonth() + 1).padStart(2, "0")}-${String(recent.getDate()).padStart(2, "0")}`;

    const all = data || [];
    const upcoming = all
        .filter(game => game.status !== "final" && (game.status === "live" || game.game_date >= today))
        .slice(0, 3);
    const justFinished = all.filter(game => game.status === "final" && game.game_date >= recentIso);

    SHEET_GAMES = SHEET_PRACTICE ? all : [...justFinished, ...upcoming];

    // Whatever sheet is open stays in the list, whatever its date or status.
    if (sheetGame && !SHEET_GAMES.some(game => String(game.id) === String(sheetGame.id))) {
        SHEET_GAMES.unshift(sheetGame);
    }

    const select = document.getElementById("sheet-game-select");
    const current = sheetGame ? String(sheetGame.id) : "";

    select.innerHTML = `<option value="">— Select a game —</option>` +
        SHEET_GAMES.map(game => {
            const team = id => {
                const t = TEAMS.find(x => String(x.id) === String(id));
                return t ? t.name : "TBD";
            };
            const tag = game.status === "live" ? " (Live)" : game.status === "final" ? " (Final)" : "";
            const label = (SHEET_PRACTICE ? "PRACTICE — " : `${game.game_date} ${formatTime12h(game.game_time ? game.game_time.substring(0, 5) : "")} — `) +
                `${team(game.away_team_id)} @ ${team(game.home_team_id)}${tag}`;
            return `<option value="${game.id}">${sheetEsc(label)}</option>`;
        }).join("");

    if (current && SHEET_GAMES.some(game => String(game.id) === current)) {
        select.value = current;
    }
}


/* =========================================
   OPENING A GAME'S SHEET
   ========================================= */

async function onSheetGameChange() {
    const gameId = document.getElementById("sheet-game-select").value;
    const sheet = document.getElementById("sheet");
    const empty = document.getElementById("sheet-empty");
    const printButton = document.getElementById("sheet-print-button");

    if (!gameId) {
        sheetGame = null;
        sheetRows = null;
        sheetGoalies = null;
        sheet.hidden = true;
        empty.hidden = false;
        printButton.hidden = true;
        updateSheetSaveStatus();
        return;
    }

    const game = SHEET_GAMES.find(g => String(g.id) === String(gameId));
    if (!game) return;

    empty.hidden = true;
    sheet.hidden = false;
    sheet.innerHTML = `<p class="gs-loading">Opening the sheet…</p>`;

    const [goals, penalties, goaliePeriods, attendance] = await Promise.all([
        sheetDb().from("game_goals").select("*").eq("game_id", game.id),
        sheetDb().from("game_penalties").select("*").eq("game_id", game.id),
        sheetDb().from("game_goalie_periods").select("*").eq("game_id", game.id),
        sheetDb().from("game_attendance").select("*").eq("game_id", game.id)
    ]);

    // Somebody picked a different game while this one was loading.
    if (document.getElementById("sheet-game-select").value !== String(gameId)) return;

    const failed = [goals, penalties, goaliePeriods, attendance].find(result => result.error);
    if (failed) {
        console.error(failed.error);
        sheet.innerHTML = `<p class="gs-loading">Couldn't open this sheet. Check the connection and pick the game again.</p>`;
        return;
    }

    sheetGame = game;
    sheetRows = {
        goal: { home: [], away: [] },
        pen: { home: [], away: [] }
    };
    sheetAttendance = { home: new Set(), away: new Set() };

    (goals.data || []).slice().sort(sheetChronological).forEach(db => {
        sheetRows.goal[sheetSideForTeamId(db.team_id)].push(sheetNewGoalRow(db));
    });

    (penalties.data || []).slice().sort(sheetChronological).forEach(db => {
        sheetRows.pen[sheetSideForTeamId(db.team_id)].push(sheetNewPenRow(db));
    });

    const otSeconds = overtimeLengthSeconds(goals.data || [], goaliePeriods.data || []);
    sheetGoalies = {};
    SHEET_SIDES.forEach(side => {
        const teamRows = (goaliePeriods.data || []).filter(db => sheetSideForTeamId(db.team_id) === side);
        sheetGoalies[side] = sheetBuildGoalieBox(side, teamRows, otSeconds);
    });

    (attendance.data || []).forEach(db => {
        sheetAttendance[sheetSideForTeamId(db.team_id)].add(String(db.player_id));
    });

    SHEET_ROW_KINDS.forEach(kind => {
        SHEET_SIDES.forEach(side => sheetPadRows(kind, side));
    });

    printButton.hidden = false;
    renderSheet();
    updateSheetSaveStatus();
    sheetTickEveryoneByDefault();
}


/* =========================================
   DRAWING THE SHEET
   ========================================= */

function sheetPeriodOptionsHtml(selected) {
    return `<option value=""></option>` + SHEET_PERIODS.map(p =>
        `<option value="${p}" ${p === selected ? "selected" : ""}>${p}</option>`
    ).join("");
}

// The two rolls of a time: minutes 0-20, then seconds 00-59.
function sheetClockHtml(attr, target, label) {
    const minutes = Array.from({ length: 21 }, (_, i) => String(i));
    const seconds = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));
    const options = (values, selected) => `<option value=""></option>` +
        values.map(v => `<option value="${v}" ${v === selected ? "selected" : ""}>${v}</option>`).join("");
    return `
        <select class="gs-ink gs-roll" ${attr}="timeMin" aria-label="${label}, minutes">${options(minutes, target.timeMin)}</select>
        <span class="gs-colon" aria-hidden="true">:</span>
        <select class="gs-ink gs-roll" ${attr}="timeSec" aria-label="${label}, seconds">${options(seconds, target.timeSec)}</select>
    `;
}

// A box that shows just a sweater number but opens the full list of
// players ("9 – Bergeron, Ken") to pick from: the list sits invisibly
// over the number.
function sheetPickHtml(field, side, selectedId, label) {
    return `
        <span class="gs-cell gs-pick">
            <span class="gs-pick-shown" aria-hidden="true"></span>
            <select class="gs-ink gs-pick-select" data-field="${field}" aria-label="${label}">${sheetPlayerOptionsHtml(side, selectedId)}</select>
        </span>
    `;
}

// The team's roster for every player box, number and name together
// ("9 – Bergeron, Ken") in sweater-number order, since the number is
// what gets called out. Whoever's already on the line is always listed,
// even if he's since left the roster.
function sheetPlayerOptionsHtml(side, selectedId) {
    const players = sheetRoster(side);
    const selected = sheetPlayer(selectedId);
    if (selected && !players.some(p => String(p.id) === String(selected.id))) players.push(selected);

    return `<option value=""></option>` + players.map(p =>
        `<option value="${p.id}" ${String(p.id) === String(selectedId) ? "selected" : ""}>${p.number != null ? p.number + " – " : ""}${sheetEsc(p.last)}, ${sheetEsc(p.first)}</option>`
    ).join("");
}

// The offence list, with its short codes. A loaded offence that isn't on
// the standard list (an older free-typed one) gets its own entry so it's
// shown as written.
function sheetOffenceOptionsHtml(selected) {
    const known = isKnownInfraction(selected);
    return `<option value=""></option>` +
        INFRACTION_TYPES.map(t =>
            `<option value="${sheetEsc(t.name)}" ${selected === t.name ? "selected" : ""}>${sheetEsc(t.name)}</option>`
        ).join("") +
        (selected && !known ? `<option value="${sheetEsc(selected)}" selected>${sheetEsc(selected)}</option>` : "") +
        `<option value="__other__">Other…</option>`;
}

// When the penalized player comes back ON, as a time on the clock.
//
// Unless the timekeeper has changed it, it's the time he went OFF less the
// length of the penalty (run time), carried into the next period if the
// period ends first. The clock counts down and no penalty is longer than a
// period, so an ON time higher on the clock than OFF is in the next period.
function sheetPenaltyOnSeconds(row) {
    const written = parseClockToSeconds(row.timeOn);
    if (written != null) return written;

    const off = parseClockToSeconds(row.time);
    if (off == null || row.minutes == null) return null;

    const on = off - row.minutes * 60;
    return on >= 0 ? on : REGULATION_PERIOD_SECONDS + on;
}

// How long he sat, in seconds, for an ON time picked on the rolls.
function sheetPenaltyServedSeconds(row, onSeconds) {
    const off = parseClockToSeconds(row.time);
    if (off == null || onSeconds == null) return null;
    return onSeconds <= off ? off - onSeconds : off + (REGULATION_PERIOD_SECONDS - onSeconds);
}

// The ON box: minutes and seconds rolls, like OFF. It fills itself in
// (grey) and the timekeeper can change it (then it's blue, written in).
function sheetOnClockHtml(row) {
    const seconds = sheetPenaltyOnSeconds(row);
    const parts = seconds == null ? { timeMin: null, timeSec: null } : {
        timeMin: String(Math.floor(seconds / 60)),
        timeSec: String(seconds % 60).padStart(2, "0")
    };
    return sheetClockHtml("data-field", parts, "Time back on").replace(/data-field="time(Min|Sec)"/g, 'data-field="on$1"');
}

// Something picked on the ON rolls. Back on exactly 3 or 7 minutes after
// OFF is a minor or a major, worked out as usual; any other time is kept
// as written in (back early on a power-play goal, say). Clearing the
// rolls goes back to the worked-out time.
function sheetSetPenaltyOn(row, el, field, value) {
    const minEl = el.querySelector('[data-field="onMin"]');
    const secEl = el.querySelector('[data-field="onSec"]');
    let min = minEl.value;
    let sec = secEl.value;

    if (value === "") {
        row.timeOn = null;
        return;
    }

    // Minutes picked first: the seconds start at :00.
    if (field === "onMin" && sec === "") sec = "00";
    if (min === "20") sec = "00";
    if (min === "") return;   // seconds picked before minutes: wait for the minutes

    const onSeconds = parseInt(min, 10) * 60 + parseInt(sec, 10);
    const served = sheetPenaltyServedSeconds(row, onSeconds);

    const length = SHEET_PENALTY_LENGTHS.find(l => l.minutes * 60 === served);
    if (length) {
        row.minutes = length.minutes;
        row.timeOn = null;
    } else {
        if (row.minutes == null) row.minutes = SHEET_DEFAULT_PENALTY_MINUTES;
        row.timeOn = formatSecondsAsClock(onSeconds);
    }
}

function sheetEraseHtml() {
    return `<span class="gs-erase-cell"><button type="button" class="gs-erase" data-action="erase" aria-label="Erase this line" title="Erase this line">✕</button></span>`;
}

function sheetPenRowHtml(side, row) {
    return `
        <div class="gs-row" data-kind="pen" data-side="${side}" data-key="${row.key}">
            <span class="gs-cell"><select class="gs-ink" data-field="period" aria-label="Period">${sheetPeriodOptionsHtml(row.period)}</select></span>
            <span class="gs-cell gs-name"><select class="gs-ink" data-field="player" aria-label="Penalized player">${sheetPlayerOptionsHtml(side, row.playerId)}</select></span>
            <span class="gs-cell gs-clock">${sheetClockHtml("data-field", row, "Time off")}</span>
            <span class="gs-cell gs-clock gs-on ${row.timeOn ? "is-written" : ""}">${sheetOnClockHtml(row)}</span>
            <span class="gs-cell gs-name"><select class="gs-ink" data-field="infraction" aria-label="Offence">${sheetOffenceOptionsHtml(row.infraction)}</select></span>
            ${sheetEraseHtml()}
            <span class="gs-note"></span>
        </div>
    `;
}

function sheetGoalRowHtml(side, row) {
    return `
        <div class="gs-row" data-kind="goal" data-side="${side}" data-key="${row.key}">
            <span class="gs-cell"><select class="gs-ink" data-field="period" aria-label="Period">${sheetPeriodOptionsHtml(row.period)}</select></span>
            <span class="gs-cell gs-name"><select class="gs-ink" data-field="player" aria-label="Goal scored by (name)">${sheetPlayerOptionsHtml(side, row.gId)}</select></span>
            <span class="gs-cell gs-clock">${sheetClockHtml("data-field", row, "Time of goal")}</span>
            ${sheetPickHtml("g", side, row.gId, "Goal scored by")}
            ${sheetPickHtml("a1", side, row.a1Id, "First assist")}
            ${sheetPickHtml("a2", side, row.a2Id, "Second assist")}
            ${sheetEraseHtml()}
            <span class="gs-note"></span>
        </div>
    `;
}

const SHEET_ROW_HTML = { goal: sheetGoalRowHtml, pen: sheetPenRowHtml };

function sheetRowsHtml(kind, side) {
    return sheetRows[kind][side].map(row => SHEET_ROW_HTML[kind](side, row)).join("");
}

// The printed roster: # / last name / first name in sweater-number order,
// skaters first and the goalies below a gap. The tick goes in the margin beside the name.
function sheetRosterHtml(side) {
    const roster = sheetRoster(side);
    if (!roster.length) return `<p class="gs-roster-empty">No players on this roster yet.</p>`;

    const line = p => `
        <label class="gs-roster-row">
            <input type="checkbox" data-action="attendance" data-side="${side}" data-player="${p.id}" ${sheetAttendance[side].has(String(p.id)) ? "checked" : ""}>
            <span class="gs-tick" aria-hidden="true"></span>
            <span class="gs-roster-no">${p.number != null ? p.number : ""}</span>
            <span class="gs-roster-name">${sheetEsc(p.last)}</span>
            <span class="gs-roster-name">${sheetEsc(p.first)}</span>
        </label>
    `;

    const skaters = roster.filter(p => !isGoaliePosition(p.position));
    const goalies = roster.filter(p => isGoaliePosition(p.position));

    return skaters.map(line).join("") +
        (skaters.length && goalies.length ? `<div class="gs-roster-gap"></div>` : "") +
        goalies.map(line).join("");
}

// "Check all" / "Uncheck all" above the roster, whichever applies.
function sheetRosterAllHtml(side) {
    const roster = sheetRoster(side);
    if (!roster.length) return "";
    const allIn = roster.every(p => sheetAttendance[side].has(String(p.id)));
    return allIn
        ? `<button type="button" class="gs-roster-all-button" data-action="attendance-all" data-side="${side}" data-check="0">Uncheck all</button>`
        : `<button type="button" class="gs-roster-all-button" data-action="attendance-all" data-side="${side}" data-check="1">✓ Check all</button>`;
}

function redrawSheetRoster(side) {
    const roster = document.getElementById(`sheet-roster-${side}`);
    const all = document.getElementById(`sheet-roster-all-${side}`);
    if (roster) roster.innerHTML = sheetRosterHtml(side);
    if (all) all.innerHTML = sheetRosterAllHtml(side);
}

// The goalies who can be picked on an added line: the roster's goalies,
// plus anyone already on a line in this box.
function sheetGoalieOptionsHtml(side, box, selectedId) {
    const goalies = sheetRoster(side).filter(p => isGoaliePosition(p.position));
    box.lines.forEach(line => {
        const player = sheetPlayer(line.goalieId);
        if (player && !goalies.some(p => String(p.id) === String(player.id))) goalies.push(player);
    });

    return `<option value=""></option>` + goalies.map(p =>
        `<option value="${p.id}" ${String(p.id) === String(selectedId) ? "selected" : ""}>${p.number != null ? p.number + " – " : ""}${sheetEsc(p.last)}, ${sheetEsc(p.first)}</option>`
    ).join("");
}

function sheetGoalieLineHtml(side, box, line) {
    const player = sheetPlayer(line.goalieId);
    const name = player ? `${player.first} ${player.last}` : "the goalie";

    // A printed line has the goalie's number to tap; an added line has a
    // number box that opens the list of goalies.
    const numberCell = line.extra
        ? `<span class="gs-goalie-no gs-pick">
               <span class="gs-pick-shown" aria-hidden="true"></span>
               <select class="gs-ink gs-pick-select" data-gfield="goalieId" aria-label="Goalie who came out">${sheetGoalieOptionsHtml(side, box, line.goalieId)}</select>
           </span>`
        : `<button type="button" class="gs-goalie-no" data-action="goalie-played" title="${sheetEsc(name)} — tap if he played">${sheetEsc(line.spare && player && player.number == null ? "SP" : sheetNumberOf(line.goalieId) || "?")}</button>`;

    const spareName = line.spare
        ? `<div class="gs-spare-name">
               <span>Spare: ${sheetEsc(sheetFullName(player))}${player && player.team ? ` (${sheetEsc(teamName(player.team))})` : ""}</span>
           </div>`
        : "";

    return `${spareName}
        <div class="gs-goalie-row ${line.extra ? "is-extra" : ""} ${line.spare ? "is-spare" : ""}" data-line="${line.key}" ${line.extra ? "" : `data-goalie="${line.goalieId}"`}>
            ${numberCell}
            <span class="gs-cell gs-ga" title="Goals against, worked out from the goal times"></span>
            <span class="gs-cell gs-goalie-time">
                <select class="gs-ink gs-goalie-period" data-gfield="period" aria-label="Period ${sheetEsc(name)} came out in">
                    <option value=""></option>
                    ${GOALIE_CLOCK_PERIODS.map(p => `<option value="${p}">${SHEET_PERIOD_ORDINAL[p]}</option>`).join("")}
                </select>
                ${sheetClockHtml("data-gfield", line, `Time ${sheetEsc(name)} came out`)}
                ${line.extra || line.spare ? `<button type="button" class="gs-goalie-remove" data-action="goalie-remove" aria-label="${line.spare ? "Remove this spare" : "Remove this goalie change"}" title="${line.spare ? "Remove this spare" : "Remove this goalie change"}">✕</button>` : ""}
            </span>
        </div>
    `;
}

function sheetGoalieBoxHtml(side) {
    const box = sheetGoalies[side];
    const lines = box.lines.map(line => sheetGoalieLineHtml(side, box, line)).join("");

    return `
        <div class="gs-goalies ${box.readOnly ? "is-read-only" : ""}" data-side="${side}">
            <div class="gs-goalie-row gs-goalie-head">
                <span></span>
                <span class="gs-cell">Goals</span>
                <span class="gs-cell">Time off</span>
            </div>
            ${lines || `<p class="gs-roster-empty">No goalies on this roster.</p>`}
            <p class="gs-goalie-story" id="sheet-goalie-story-${side}"></p>
            ${box.readOnly ? "" : box.change ? sheetGoalieChangeHtml(side, box) : box.spare ? sheetSpareFormHtml(side, box) : `
                ${lines ? `<button type="button" class="gs-add gs-goalie-add" data-action="goalie-add">+ Goalie change</button>` : ""}
                <button type="button" class="gs-add gs-spare-add" data-action="spare-open">+ Spare goalie</button>`}
            <p class="gs-goalie-foot" id="sheet-goalie-foot-${side}"></p>
        </div>
    `;
}

function sheetTeamHtml(side) {
    const other = sheetOtherSide(side);
    return `
        <section class="gs-team" data-side="${side}">

            <div class="gs-top">

                <div class="gs-top-roster">
                    <div class="gs-side-head">
                        <span class="gs-side-letter">${SHEET_SIDE_LETTER[side]}</span>
                        <span class="gs-side-title">${SHEET_SIDE_TITLE[side]}</span>
                    </div>
                    <div class="gs-team-band">${sheetEsc(sheetTeamName(side))}</div>
                    <div class="gs-roster-all gs-screen-only" id="sheet-roster-all-${side}">${sheetRosterAllHtml(side)}</div>
                    <div class="gs-roster" id="sheet-roster-${side}">${sheetRosterHtml(side)}</div>
                </div>

                <div class="gs-top-boxes">
                    ${sheetGoalieBoxHtml(side)}
                    <div class="gs-score" id="sheet-score-${side}" data-shows="${other}"></div>
                </div>

            </div>

            <div class="gs-box gs-box-pen">
                <h3 class="gs-box-title">Penalties</h3>
                <div class="gs-row gs-head">
                    <span class="gs-cell">Per.</span>
                    <span class="gs-cell">Player</span>
                    <span class="gs-cell">OFF</span>
                    <span class="gs-cell">ON</span>
                    <span class="gs-cell">S/W</span>
                    <span class="gs-erase-cell"></span>
                </div>
                <div class="gs-rows" id="sheet-pen-${side}">${sheetRowsHtml("pen", side)}</div>
                <button type="button" class="gs-add gs-row-add" data-action="row-add" data-kind="pen" data-side="${side}">+ Add penalty</button>
            </div>

            <div class="gs-box gs-box-goal">
                <h3 class="gs-box-title">Goals</h3>
                <div class="gs-row gs-head">
                    <span class="gs-cell">Per</span>
                    <span class="gs-cell">Player</span>
                    <span class="gs-cell">Time</span>
                    <span class="gs-cell">Goal</span>
                    <span class="gs-cell">Assist</span>
                    <span class="gs-cell">Assist</span>
                    <span class="gs-erase-cell"></span>
                </div>
                <div class="gs-rows" id="sheet-goal-${side}">${sheetRowsHtml("goal", side)}</div>
                <button type="button" class="gs-add gs-row-add" data-action="row-add" data-kind="goal" data-side="${side}">+ Add goal</button>
            </div>

        </section>
    `;
}

function renderSheet() {
    const game = sheetGame;
    const sheet = document.getElementById("sheet");
    const slot = sheetGameSlot(game);

    sheet.innerHTML = `
        ${SHEET_PRACTICE ? `<div class="gs-practice-strip"><strong>Practice game</strong> Nothing written here is saved or shown on the site.</div>` : ""}
        <div class="gs-banner">
            <span class="gs-banner-game">Game${slot ? " " + slot : ""}</span>
            <span class="gs-banner-date">${sheetEsc(sheetLongDate(game.game_date))}</span>
            <span class="gs-banner-time">
                ${sheetEsc(formatTime12h(game.game_time ? game.game_time.substring(0, 5) : ""))}
                <span class="gs-stamp" id="sheet-stamp" hidden></span>
            </span>
        </div>

        ${sheetRefsHtml()}

        <div class="gs-topbar gs-screen-only">
            <div class="gs-legend">
                <span><i class="is-input"></i>Fill in</span>
                <span><i class="is-auto"></i>Works itself out</span>
                <span><i class="is-pencil"></i>Not saved yet</span>
                <span><i class="is-bad"></i>Needs fixing</span>
            </div>
            <button type="button" class="button gs-start-button" id="sheet-start-button" data-action="start">Start game — go live</button>
        </div>

        <div class="gs-side-tabs" role="tablist">
            ${SHEET_SIDES.map(side => `
                <button type="button" role="tab" data-action="show-side" data-side="${side}">
                    <strong>${SHEET_SIDE_LETTER[side]}</strong> ${sheetEsc(sheetTeamName(side))}
                </button>
            `).join("")}
        </div>

        <div class="gs-teams">
            ${SHEET_SIDES.map(sheetTeamHtml).join("")}
        </div>

        <div class="gs-signoff gs-screen-only">
            <label class="gs-ot">
                <input type="checkbox" id="sheet-went-ot" ${game.went_ot ? "checked" : ""}>
                <span class="gs-tick" aria-hidden="true"></span>
                <span>Decided in overtime or a shootout <small>(the loser gets a point)</small></span>
            </label>
            <div class="gs-signoff-actions">
                <span class="gs-signoff-message" id="sheet-signoff-message"></span>
                <button type="button" class="button" id="sheet-final-button" data-action="final">Game over — mark final</button>
                <button type="button" class="gs-tool-button" id="sheet-reopen-button" data-action="reopen">Reopen game</button>
            </div>
        </div>
    `;

    SHEET_ROW_KINDS.forEach(kind => {
        SHEET_SIDES.forEach(side => {
            sheetRows[kind][side].forEach(row => refreshSheetRow(kind, side, row));
        });
    });

    refreshSheetTotals();
    refreshSheetStatus();
    setSheetActiveSide(sheetActiveSide);
}

// Shows one team at a time on a phone; on anything wider both are side by
// side and the tabs are hidden (see css/sheet.css).
function setSheetActiveSide(side) {
    sheetActiveSide = side;
    const sheet = document.getElementById("sheet");
    sheet.dataset.activeSide = side;
    sheet.querySelectorAll(".gs-side-tabs button").forEach(button => {
        const active = button.dataset.side === side;
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", active ? "true" : "false");
    });

    // The practice coach points at whichever team is showing.
    if (SHEET_PRACTICE) updateSheetCoach();
}

// Appends any newly added blank lines to a box that's already on screen.
function appendSheetRows(kind, side) {
    const container = document.getElementById(`sheet-${kind}-${side}`);
    if (!container) return;
    const rows = sheetRows[kind][side];
    for (let index = container.children.length; index < rows.length; index++) {
        container.insertAdjacentHTML("beforeend", SHEET_ROW_HTML[kind](side, rows[index]));
        refreshSheetRow(kind, side, rows[index]);
    }
}


/* =========================================
   KEEPING THE SHEET UP TO DATE
   ========================================= */

// What's wrong with a line, or what it's still waiting for -- shown
// under it. A line with nothing to say has no note.
function sheetRowNote(kind, row) {
    const problem = Object.values(row.bad).find(Boolean);
    if (problem) return { text: problem, problem: true };

    if (row.failed) return { text: "Not saved — tap here to try again", problem: true, retry: true };

    if (!sheetRowHasEntry(kind, row)) return { text: "" };

    const missing = sheetRowMissing(kind, row);
    if (missing) {
        // A line saved before a time was required, and not touched since:
        // it stays as it is, with a nudge to finish it.
        if (row.id && !row.touched) return { text: `Saved earlier without it — ${missing} to finish the line`, legacy: true };
        // Already saved once: what's in the database is the line as it
        // was before this change, so say so.
        if (row.id) return { text: `Change not saved — ${missing}, or ✕ to erase the line`, problem: true };
        return { text: `Not saved yet — ${missing}` };
    }

    return { text: "" };
}

// Which bit of the row a box shows. The Player box and the number box
// beside it are two views of the same pick.
function sheetRowFieldValue(kind, row, field) {
    if (kind === "goal") {
        if (field === "player" || field === "g") return row.gId;
        if (field === "a1" || field === "a2") return row[field + "Id"];
    } else if (field === "player") {
        return row.playerId;
    }
    return row[field];
}

// Redraws one line from its row: boxes tidied to what was saved, problem
// boxes in red, the note underneath, and whether it's ink (saved) or
// still highlighted (not saved yet).
function refreshSheetRow(kind, side, row, justWritten) {
    const el = sheetRowEl(row);
    if (!el) return;

    el.querySelectorAll("[data-field]").forEach(control => {
        const field = control.dataset.field;
        // A box that's being used right now is left alone, unless it's
        // the one that was just written in.
        const busy = document.activeElement === control && control !== justWritten;

        if (field === "onMin" || field === "onSec") {
            // ON follows OFF until it's written in, so it's redrawn below.
        } else if (!busy) {
            const raw = sheetRowFieldValue(kind, row, field);
            const value = raw == null ? "" : String(raw);
            if (control.value !== value) control.value = value;
        }

        // A number box shows the sweater number of whoever's picked.
        if (control.classList.contains("gs-pick-select")) {
            control.parentElement.querySelector(".gs-pick-shown").textContent = sheetNumberOf(sheetRowFieldValue(kind, row, field));
        }

        if (!field.startsWith("time")) control.closest(".gs-cell").classList.toggle("is-bad", !!row.bad[field]);
    });

    const clock = el.querySelector(".gs-clock:not(.gs-on)");
    if (clock) clock.classList.toggle("has-time", row.timeMin != null || row.timeSec != null);

    const on = el.querySelector(".gs-on");
    if (on) {
        const busy = [...on.querySelectorAll("select")].some(control => document.activeElement === control && control !== justWritten);
        if (!busy) on.innerHTML = sheetOnClockHtml(row);
        on.classList.toggle("is-written", !!row.timeOn);
        on.classList.toggle("has-time", sheetPenaltyOnSeconds(row) != null);
    }

    const note = sheetRowNote(kind, row);
    const noteEl = el.querySelector(".gs-note");
    noteEl.textContent = note.text;
    noteEl.classList.toggle("is-problem", !!note.problem);
    noteEl.classList.toggle("is-retry", !!note.retry);

    const used = sheetRowHasEntry(kind, row);
    const saved = !!row.id && (!note.text || !!note.legacy);
    el.classList.toggle("is-used", used);
    el.classList.toggle("is-saved", saved);
    el.classList.toggle("is-pencil", used && !saved);
}

// One team's goalie box: who's circled as having played, the times,
// each goalie's goals against, and anything that still needs sorting out.
function refreshSheetGoalies(side, justWritten) {
    const box = sheetGoalies[side];
    const el = document.querySelector(`.gs-goalies[data-side="${side}"]`);
    if (!el) return;

    const otSeconds = sheetOvertimeSeconds(sheetRows, sheetGoalies);
    const stints = box.readOnly
        ? box.dbRows.map(stint => ({ ...stint }))
        : sheetGoalieStints(box.lines, otSeconds);

    // Goals against, charged to whoever was in net when each goal went in.
    const against = sheetRows.goal[sheetOtherSide(side)]
        .filter(row => row.id && row.gId)
        .map(row => ({ period: row.period, game_time: row.time }));
    const counts = goalsAgainstByGoalieRow(stints, against, otSeconds);

    box.lines.forEach(line => {
        const rowEl = el.querySelector(`.gs-goalie-row[data-line="${line.key}"]`);
        if (!rowEl) return;

        // A read-only box has no line for each stint, so each goalie's
        // goals are added up on his first line.
        const mine = box.readOnly
            ? (box.lines.find(l => String(l.goalieId) === String(line.goalieId)) === line
                ? stints.filter(stint => String(stint.goalie_id) === String(line.goalieId))
                : [])
            : stints.filter(stint => stint.line === line);
        const playing = mine.length > 0;

        const numberEl = rowEl.querySelector(".gs-goalie-no");
        numberEl.classList.toggle("is-playing", playing);
        if (!line.extra) numberEl.setAttribute("aria-pressed", playing ? "true" : "false");
        else numberEl.querySelector(".gs-pick-shown").textContent = sheetNumberOf(line.goalieId);

        rowEl.querySelector(".gs-ga").textContent = playing
            ? mine.reduce((sum, stint) => sum + counts.get(stint), 0)
            : "";

        rowEl.querySelectorAll("[data-gfield]").forEach(control => {
            const field = control.dataset.gfield;
            control.disabled = box.readOnly;
            if (document.activeElement === control && control !== justWritten) return;
            const value = line[field] == null ? "" : String(line[field]);
            if (control.value !== value) control.value = value;
        });

        rowEl.querySelector(".gs-goalie-time").classList.toggle("has-time", line.timeMin != null || line.timeSec != null);
    });

    const story = document.getElementById(`sheet-goalie-story-${side}`);
    if (story) story.textContent = sheetGoalieStoryText(stints);

    const foot = document.getElementById(`sheet-goalie-foot-${side}`);
    const halfPicked = box.lines.map(sheetClockMissing).find(Boolean);
    const stillIn = stints.filter(stint => !stint.time_out).length;
    let message = "";
    let retry = false;

    if (box.readOnly) message = "These goalie changes were entered in Admin and don't fit this box — change them there.";
    else if (halfPicked) message = `Not saved yet — ${halfPicked}.`;
    else if (box.failed) { message = "Goalies not saved — tap here to try again"; retry = true; }
    else if (stillIn > 1) message = "Write the time the first goalie came out.";
    else if (box.lines.some(line => line.extra && !line.goalieId && (line.timeMin != null || line.timeSec != null))) message = "Pick which goalie came out on the added line.";
    else if (stints.length && stillIn === 0) message = "Who went in? Tap his number.";
    else if (box.lines.some(sheetSpareIsBlank)) message = "When the spare goes in, use + Goalie change.";

    foot.textContent = message;
    foot.classList.toggle("is-retry", retry);
}

// The other team's score by period (printed beside this team's goalies),
// and each goalie's goals against -- all worked out from the goals that
// are saved on the sheet.
function refreshSheetTotals() {
    if (!sheetGame) return;

    SHEET_SIDES.forEach(side => {
        const el = document.getElementById(`sheet-score-${side}`);
        if (!el) return;

        const shows = el.dataset.shows;
        const goals = sheetRows.goal[shows].filter(row => row.id);
        const count = period => goals.filter(row => row.period === period).length;

        // The paper has 1, 2, 3 and Total; OT and SO get a box only in a
        // game that has a goal in them.
        const periods = ["1", "2", "3"].concat(["OT", "SO"].filter(count));
        const started = SHEET_SIDES.some(s => sheetRows.goal[s].some(row => row.id));

        el.style.setProperty("--gs-score-columns", periods.length);
        el.innerHTML = `
            <div class="gs-score-label">${SHEET_SIDE_SHORT[shows]}</div>
            <div class="gs-score-grid">
                ${periods.map(p => `<span class="gs-cell gs-score-head">${p}</span>`).join("")}
                <span class="gs-cell gs-score-head">Total</span>
                ${periods.map(p => `<span class="gs-cell gs-written" data-period="${p}">${count(p) || ""}</span>`).join("")}
                <span class="gs-cell gs-written gs-score-total" data-period="total">${started ? goals.length : ""}</span>
            </div>
        `;

        refreshSheetGoalies(side);
    });
}

// The LIVE / FINAL stamp and which of the sign-off buttons apply.
function refreshSheetStatus() {
    if (!sheetGame) return;
    const status = sheetGame.status;

    const stamp = document.getElementById("sheet-stamp");
    if (!stamp) return;
    stamp.hidden = status !== "final" && status !== "live";
    stamp.textContent = (SHEET_PRACTICE ? "Practice · " : "") + (status === "final" ? "Final" : "Live");
    stamp.classList.toggle("is-live", status === "live");

    document.getElementById("sheet-start-button").hidden = status !== "scheduled";
    document.getElementById("sheet-final-button").hidden = status === "final";
    document.getElementById("sheet-reopen-button").hidden = status !== "final";

    if (SHEET_PRACTICE) updateSheetCoach();
}

function sheetFailedRows() {
    const failed = [];
    SHEET_ROW_KINDS.forEach(kind => {
        SHEET_SIDES.forEach(side => {
            sheetRows[kind][side].forEach(row => {
                if (row.failed) failed.push({ kind, side, row });
            });
        });
    });
    return failed;
}

// "All saved" / "Saving…" / "n lines not saved" beside the game picker.
function updateSheetSaveStatus() {
    const el = document.getElementById("sheet-save-status");
    if (!el) return;

    el.classList.remove("is-saving", "is-problem");

    if (SHEET_PRACTICE) updateSheetCoach();

    if (!sheetGame || !sheetRows) {
        el.textContent = "";
        return;
    }

    const failed = sheetFailedRows().length + SHEET_SIDES.filter(side => sheetGoalies[side].failed).length;

    if (sheetPendingSaves > 0) {
        el.textContent = "Saving…";
        el.classList.add("is-saving");
    } else if (failed) {
        el.innerHTML = `${failed} line${failed === 1 ? "" : "s"} not saved <button type="button" class="gs-retry" data-action="retry-all">Try again</button>`;
        el.classList.add("is-problem");
    } else {
        el.textContent = SHEET_PRACTICE ? "Practice only — nothing here is saved to the site" : "✓ Everything on the sheet is saved";
    }
}


/* =========================================
   SAVING

   Every save for one line goes through that line's own queue, so a
   second change made while the first is still on its way can't overtake
   it (or insert the same goal twice). Each team's goalie box has one
   queue of its own for the same reason.
   ========================================= */

const SHEET_TABLE = { goal: "game_goals", pen: "game_penalties" };

function sheetRowPayload(kind, row) {
    if (kind === "goal") {
        return {
            period: row.period,
            game_time: row.time || null,
            scorer_id: row.gId,
            assist1_id: row.a1Id || null,
            assist2_id: row.a2Id || null
        };
    }
    return {
        period: row.period,
        game_time: row.time || null,
        player_id: row.playerId,
        minutes: row.minutes || SHEET_DEFAULT_PENALTY_MINUTES,
        time_on: row.timeOn || null,
        infraction: row.infraction || null
    };
}

function queueSheetRowSave(kind, side, row) {
    const game = sheetGame;
    const rows = sheetRows;
    const teamId = sheetTeamId(side);

    sheetPendingSaves++;
    updateSheetSaveStatus();

    row.chain = row.chain.then(async () => {
        // The line may have been erased, or changed again, while waiting.
        if (row.erased || !sheetRowIsComplete(kind, row)) return;

        const payload = sheetRowPayload(kind, row);
        let result;

        if (row.id) {
            result = await sheetDb().from(SHEET_TABLE[kind]).update(payload).eq("id", row.id);
        } else {
            result = await sheetDb()
                .from(SHEET_TABLE[kind])
                .insert({ game_id: game.id, team_id: teamId, ...payload })
                .select()
                .single();
            if (!result.error && result.data) row.id = result.data.id;
        }

        if (result.error) throw result.error;
        row.failed = false;
    }).catch(error => {
        console.error("Score sheet save failed:", error);
        row.failed = true;
    }).then(() => {
        sheetPendingSaves--;
        if (rows === sheetRows) {
            refreshSheetRow(kind, side, row);
            refreshSheetTotals();
        }
        updateSheetSaveStatus();
        if (kind === "goal") queueSheetScoreSync(game, rows);
    });

    return row.chain;
}

// Takes a line off the sheet (and out of the database, if it was saved).
function queueSheetRowErase(kind, side, row) {
    const game = sheetGame;
    const rows = sheetRows;

    row.erased = true;
    sheetPendingSaves++;
    updateSheetSaveStatus();

    row.chain = row.chain.then(async () => {
        if (!row.id) return;
        const { error } = await sheetDb().from(SHEET_TABLE[kind]).delete().eq("id", row.id);
        if (error) throw error;
        row.id = null;
    }).then(() => {
        // Gone: the lines below move up and a fresh blank one goes on the end.
        const list = rows[kind][side];
        const index = list.indexOf(row);
        if (index !== -1) list.splice(index, 1);
        if (rows === sheetRows) {
            sheetPadRows(kind, side);
            const container = document.getElementById(`sheet-${kind}-${side}`);
            if (container) {
                container.innerHTML = sheetRowsHtml(kind, side);
                list.forEach(r => refreshSheetRow(kind, side, r));
            }
        }
    }).catch(error => {
        console.error("Score sheet erase failed:", error);
        row.erased = false;
        row.failed = true;
        alert("That line couldn't be erased. Check the connection and try again.");
    }).then(() => {
        sheetPendingSaves--;
        if (rows === sheetRows) {
            refreshSheetRow(kind, side, row);
            refreshSheetTotals();
        }
        updateSheetSaveStatus();
        if (kind === "goal") queueSheetScoreSync(game, rows);
    });

    return row.chain;
}

// Makes the saved goalie records for one team match its goalie box:
// existing rows are updated in place, extra ones added or removed.
function queueSheetGoalieSync(side) {
    const game = sheetGame;
    const rows = sheetRows;
    const goalies = sheetGoalies;
    const box = goalies[side];
    const teamId = sheetTeamId(side);

    if (box.readOnly) return box.chain;

    sheetPendingSaves++;
    updateSheetSaveStatus();

    box.chain = box.chain.then(async () => {
        // Worked out when the save actually runs, so it's always the
        // latest state of the box that's written.
        const wanted = sheetGoalieStints(box.lines, sheetOvertimeSeconds(rows, goalies))
            .map(stint => ({ goalie_id: stint.goalie_id, period: stint.period, time_out: stint.time_out }));
        const table = () => sheetDb().from("game_goalie_periods");

        for (let i = 0; i < wanted.length; i++) {
            const existing = box.dbRows[i];
            if (existing) {
                if (sheetSameStints([existing], [wanted[i]])) continue;
                const { error } = await table().update(wanted[i]).eq("id", existing.id);
                if (error) throw error;
                Object.assign(existing, wanted[i]);
            } else {
                const { data, error } = await table()
                    .insert({ game_id: game.id, team_id: teamId, ...wanted[i] })
                    .select()
                    .single();
                if (error) throw error;
                box.dbRows.push({ id: data.id, ...wanted[i] });
            }
        }

        while (box.dbRows.length > wanted.length) {
            const extra = box.dbRows[box.dbRows.length - 1];
            const { error } = await table().delete().eq("id", extra.id);
            if (error) throw error;
            box.dbRows.pop();
        }

        box.failed = false;
    }).catch(error => {
        console.error("Score sheet goalie save failed:", error);
        box.failed = true;
    }).then(() => {
        sheetPendingSaves--;
        if (goalies === sheetGoalies) refreshSheetGoalies(side);
        updateSheetSaveStatus();
    });

    return box.chain;
}

// After any goal is added, changed or erased: count the goals saved on
// the sheet and write the score back to the game (so the score can never
// drift from the goals), and mark the game "live" the first time a goal
// goes on a sheet that's still "scheduled". One at a time, in order.
function queueSheetScoreSync(game, rows) {
    sheetScoreChain = sheetScoreChain.then(async () => {
        const awayScore = rows.goal.away.filter(row => row.id).length;
        const homeScore = rows.goal.home.filter(row => row.id).length;

        const updates = {};
        if (game.away_score !== awayScore) updates.away_score = awayScore;
        if (game.home_score !== homeScore) updates.home_score = homeScore;
        if (game.status === "scheduled" && awayScore + homeScore > 0) updates.status = "live";
        if (!Object.keys(updates).length) return;

        const { error } = await sheetDb().from("games").update(updates).eq("id", game.id);
        if (error) throw error;

        Object.assign(game, updates);
        if (game === sheetGame) refreshSheetStatus();
    }).catch(error => {
        console.error("Score sheet couldn't update the game score:", error);
        const el = document.getElementById("sheet-signoff-message");
        if (el && game === sheetGame) el.textContent = "The score on the schedule may be behind — it will catch up with the next goal.";
    });

    return sheetScoreChain;
}

function retrySheetRow(kind, side, row) {
    row.failed = false;
    refreshSheetRow(kind, side, row);
    if (sheetRowIsComplete(kind, row)) queueSheetRowSave(kind, side, row);
    else updateSheetSaveStatus();
}

function retryAllSheetRows() {
    sheetFailedRows().forEach(({ kind, side, row }) => retrySheetRow(kind, side, row));
    SHEET_SIDES.filter(side => sheetGoalies[side].failed).forEach(queueSheetGoalieSync);
}


/* =========================================
   WRITING ON THE SHEET
   ========================================= */

function onSheetFieldChange(control) {
    const el = control.closest(".gs-row");
    if (!el || !sheetRows) return;

    const kind = el.dataset.kind;
    const side = el.dataset.side;
    const row = sheetFindRow(kind, side, el.dataset.key);
    if (!row) return;

    const field = control.dataset.field;
    const value = control.value;
    row.touched = true;

    // The player picked from a list, by his real id (or nobody).
    const picked = () => {
        const player = sheetPlayer(value);
        return player ? player.id : null;
    };

    if (field === "period") row.period = value || null;
    else if (field === "timeMin" || field === "timeSec") sheetSetClockPart(row, "time", field, value);
    else if (kind === "goal" && ["player", "g", "a1", "a2"].includes(field)) {
        if (field === "player" || field === "g") row.gId = picked();
        else row[field + "Id"] = picked();

        // The same player can't be on one goal twice.
        row.bad.a1 = row.a1Id && String(row.a1Id) === String(row.gId) ? "Same player as the goal scorer" : null;
        row.bad.a2 = row.a2Id && (String(row.a2Id) === String(row.gId) || String(row.a2Id) === String(row.a1Id)) ? "Same player twice on one goal" : null;
    } else if (field === "player") row.playerId = picked();
    else if (field === "onMin" || field === "onSec") sheetSetPenaltyOn(row, control.closest(".gs-row"), field, value);
    else if (field === "infraction") {
        if (value === "__other__") {
            const written = (prompt("Write the offence:") || "").trim();
            row.infraction = written || null;
            // Rebuild the list so the written offence shows as chosen.
            control.innerHTML = sheetOffenceOptionsHtml(row.infraction);
        } else {
            row.infraction = value || null;
        }
    }

    // A penalty is a 3-minute minor unless the ON box says otherwise.
    if (kind === "pen") {
        if (sheetRowHasEntry(kind, row)) {
            if (row.minutes == null) row.minutes = SHEET_DEFAULT_PENALTY_MINUTES;
        } else {
            row.minutes = null;
            row.timeOn = null;
        }
    }

    if (sheetPadRows(kind, side)) appendSheetRows(kind, side);

    refreshSheetRow(kind, side, row, control);
    refreshSheetTotals();

    // Any OT or shootout goal means the game went past regulation.
    if (kind === "goal" && (row.period === "OT" || row.period === "SO")) {
        const ot = document.getElementById("sheet-went-ot");
        if (ot && !ot.checked) {
            ot.checked = true;
            onSheetOvertimeChange();
        }
    }

    if (sheetRowIsComplete(kind, row)) {
        queueSheetRowSave(kind, side, row);
    } else {
        updateSheetSaveStatus();
    }
}

function onSheetErase(button) {
    const el = button.closest(".gs-row");
    if (!el || !sheetRows) return;

    const kind = el.dataset.kind;
    const side = el.dataset.side;
    const row = sheetFindRow(kind, side, el.dataset.key);
    if (!row || !sheetRowHasEntry(kind, row)) return;

    if (row.id && !confirm(`Erase this ${kind === "goal" ? "goal" : "penalty"} from the sheet?`)) return;

    queueSheetRowErase(kind, side, row);
}

// "+ Add penalty" / "+ Add goal": one more blank line on the box.
function onSheetRowAdd(button) {
    if (!sheetRows) return;
    const kind = button.dataset.kind;
    const side = button.dataset.side;

    const row = SHEET_NEW_ROW[kind](null);
    sheetRows[kind][side].push(row);
    appendSheetRows(kind, side);

    const first = sheetRowEl(row) && sheetRowEl(row).querySelector("select");
    if (first) first.focus();
}

function sheetGoalieLineFor(target) {
    const rowEl = target.closest(".gs-goalie-row");
    const boxEl = target.closest(".gs-goalies");
    if (!rowEl || !boxEl || !sheetGoalies) return null;

    const side = boxEl.dataset.side;
    const box = sheetGoalies[side];
    const line = box.lines.find(l => String(l.key) === rowEl.dataset.line);
    return line && !box.readOnly ? { side, box, line } : null;
}

// Redraws one team's whole goalie box, after a line is added or removed.
function redrawSheetGoalieBox(side) {
    const el = document.querySelector(`.gs-goalies[data-side="${side}"]`);
    if (el) el.outerHTML = sheetGoalieBoxHtml(side);
    refreshSheetGoalies(side);
}

// The period a newly timed goalie change is taken to be in when none was
// picked: the 2nd for the first change of the game (goalies split the
// game, and the paper has no period there), and for a later one the
// period after the change before it.
function sheetDefaultGoalieOutPeriod(box, line) {
    const earlier = box.lines
        .filter(l => l !== line && l.timeOut && l.period)
        .map(l => GOALIE_CLOCK_PERIODS.indexOf(l.period));
    if (!earlier.length) return SHEET_DEFAULT_GOALIE_OUT_PERIOD;
    return GOALIE_CLOCK_PERIODS[Math.min(Math.max(...earlier) + 1, 2)] || "3";
}

// A period or a time picked beside a goalie: when he came out. The
// time only counts once both of its rolls are picked.
function onSheetGoalieFieldChange(control) {
    const found = sheetGoalieLineFor(control);
    if (!found) return;
    const { side, box, line } = found;
    const field = control.dataset.gfield;

    if (field === "goalieId") {
        const player = sheetPlayer(control.value);
        line.goalieId = player ? player.id : null;
    } else if (field === "period") {
        line.period = control.value || null;
    } else {
        sheetSetClockPart(line, "timeOut", field, control.value);
        // Time rubbed out altogether: he didn't come out, so no period either.
        if (line.timeMin == null && line.timeSec == null) line.period = null;
    }

    if (line.timeOut && !line.period) line.period = sheetDefaultGoalieOutPeriod(box, line);

    // A change added with "+" for a goalie whose own printed line is still
    // blank belongs on that line -- which is also where it shows when the
    // sheet is opened again. Only a second time for the same goalie needs
    // a line of its own.
    if (line.extra && line.timeOut && line.goalieId) {
        const own = box.lines.find(l => !l.extra && String(l.goalieId) === String(line.goalieId));
        if (own && own.timeMin == null && own.timeSec == null) {
            Object.assign(own, { period: line.period, timeOut: line.timeOut, timeMin: line.timeMin, timeSec: line.timeSec });
            box.lines.splice(box.lines.indexOf(line), 1);
            redrawSheetGoalieBox(side);
            refreshSheetTotals();
            queueSheetGoalieSync(side);
            return;
        }
    }

    refreshSheetGoalies(side, control);
    refreshSheetTotals();

    if (sheetClockMissing(line)) updateSheetSaveStatus();
    else queueSheetGoalieSync(side);
}

// Tapping a goalie's number circles it: he played. (A goalie with a
// time beside him obviously played, so there's nothing to un-circle.)
function onSheetGoaliePlayed(button) {
    const found = sheetGoalieLineFor(button);
    if (!found) return;
    const { side, box, line } = found;

    if (line.timeMin != null || line.timeSec != null) return;

    line.played = !line.played;
    line.mark = Math.max(0, ...box.lines.map(l => l.mark)) + 1;

    refreshSheetGoalies(side);
    refreshSheetTotals();
    queueSheetGoalieSync(side);
}

/* ----- "+ Goalie change": a short form, filled in the way it's said
   out loud -- who came OFF, who went IN, and when. ----- */

// The goalies this box can pick from: the roster's, plus anyone already
// on a line.
function sheetGoalieChoices(side, box) {
    const goalies = sheetRoster(side).filter(p => isGoaliePosition(p.position));
    box.lines.forEach(line => {
        const player = sheetPlayer(line.goalieId);
        if (player && !goalies.some(p => String(p.id) === String(player.id))) goalies.push(player);
    });
    return goalies;
}

function sheetGoalieLabel(goalieId) {
    const player = sheetPlayer(goalieId);
    if (!player) return "?";
    return `${player.number != null ? "#" + player.number + " " : ""}${player.last}`;
}

// Who's in net right now, going by the box: the last stint, if nobody
// has written a time for him yet.
function sheetGoalieInNet(box) {
    const stints = sheetGoalieStints(box.lines, sheetOvertimeSeconds(sheetRows, sheetGoalies));
    const last = stints[stints.length - 1];
    return last && !last.time_out ? last.goalie_id : null;
}

function sheetGoalieChangeHtml(side, box) {
    const change = box.change;
    const goalies = sheetGoalieChoices(side, box);
    const options = selected => `<option value="">— pick —</option>` + goalies.map(p =>
        `<option value="${p.id}" ${String(p.id) === String(selected) ? "selected" : ""}>${p.number != null ? p.number + " – " : ""}${sheetEsc(p.last)}, ${sheetEsc(p.first)}</option>`
    ).join("");

    return `
        <div class="gs-change" role="group" aria-label="Goalie change">
            <div class="gs-change-title">Goalie change</div>
            <label class="gs-change-field">
                <span class="gs-change-label is-off">Came OFF</span>
                <select class="gs-change-select" data-chg="offId">${options(change.offId)}</select>
            </label>
            <label class="gs-change-field">
                <span class="gs-change-label is-in">Went IN</span>
                <select class="gs-change-select" data-chg="inId">${options(change.inId)}</select>
            </label>
            <div class="gs-change-field is-when">
                <span class="gs-change-label">When <small>(time left on the clock)</small></span>
                <span class="gs-change-when">
                    <select class="gs-change-period" data-chg="period" aria-label="Period of the change">
                        <option value=""></option>
                        ${GOALIE_CLOCK_PERIODS.map(p => `<option value="${p}" ${p === change.period ? "selected" : ""}>${SHEET_PERIOD_ORDINAL[p]}</option>`).join("")}
                    </select>
                    ${sheetClockHtml("data-chg", change, "Clock time of the change")}
                </span>
            </div>
            <p class="gs-change-error">${sheetEsc(change.error || "")}</p>
            <div class="gs-change-actions">
                <button type="button" class="gs-tool-button" data-action="change-cancel">Cancel</button>
                <button type="button" class="button gs-change-save" data-action="change-save">Save change</button>
            </div>
        </div>
    `;
}

// Opens the form, filled in as far as the box already knows: the goalie
// in net is the one coming off, and with two goalies the other one is
// going in.
function onSheetGoalieAdd(button) {
    const boxEl = button.closest(".gs-goalies");
    if (!boxEl || !sheetGoalies) return;

    const side = boxEl.dataset.side;
    const box = sheetGoalies[side];
    if (box.readOnly) return;

    const offId = sheetGoalieInNet(box);
    const others = sheetGoalieChoices(side, box).filter(p => String(p.id) !== String(offId));
    const inId = offId && others.length === 1 ? others[0].id : null;

    box.change = {
        offId, inId,
        period: sheetDefaultGoalieOutPeriod(box, null),
        timeMin: null, timeSec: null, time: null,
        error: ""
    };
    redrawSheetGoalieBox(side);

    const first = document.querySelector(`.gs-goalies[data-side="${side}"] .gs-change select[data-chg="${offId ? (inId ? "timeMin" : "inId") : "offId"}"]`);
    if (first) first.focus();
}

function onSheetChangeField(control) {
    const boxEl = control.closest(".gs-goalies");
    if (!boxEl || !sheetGoalies) return;
    const side = boxEl.dataset.side;
    const box = sheetGoalies[side];
    const change = box.change;
    if (!change) return;

    const field = control.dataset.chg;
    if (field === "offId" || field === "inId") {
        change[field] = control.value || null;
        // The same goalie can't come off and go in: with two goalies,
        // picking one for one side puts the other on the other side.
        const other = field === "offId" ? "inId" : "offId";
        if (change[field] && (!change[other] || String(change[other]) === String(change[field]))) {
            const rest = sheetGoalieChoices(side, box).filter(p => String(p.id) !== String(change[field]));
            change[other] = rest.length === 1 ? rest[0].id : null;
            const otherEl = boxEl.querySelector(`.gs-change [data-chg="${other}"]`);
            if (otherEl) otherEl.value = change[other] == null ? "" : String(change[other]);
        }
    } else if (field === "period") {
        change.period = control.value || null;
    } else {
        sheetSetClockPart(change, "time", field, control.value);
        const secEl = boxEl.querySelector('.gs-change [data-chg="timeSec"]');
        if (secEl && change.timeSec != null && secEl.value !== change.timeSec) secEl.value = change.timeSec;
    }

    change.error = "";
    const errorEl = boxEl.querySelector(".gs-change-error");
    if (errorEl) errorEl.textContent = "";
}

function onSheetChangeCancel(button) {
    const boxEl = button.closest(".gs-goalies");
    if (!boxEl || !sheetGoalies) return;
    const side = boxEl.dataset.side;
    sheetGoalies[side].change = null;
    redrawSheetGoalieBox(side);
}

// Writes the change onto the box the way the paper has it: the time goes
// beside the goalie who came OFF, and the goalie who went IN is circled.
function onSheetChangeSave(button) {
    const boxEl = button.closest(".gs-goalies");
    if (!boxEl || !sheetGoalies) return;
    const side = boxEl.dataset.side;
    const box = sheetGoalies[side];
    const change = box.change;
    if (!change || box.readOnly) return;

    const fail = message => {
        change.error = message;
        const el = boxEl.querySelector(".gs-change-error");
        if (el) el.textContent = message;
    };

    if (!change.offId) return fail("Pick the goalie who came OFF.");
    if (!change.inId) return fail("Pick the goalie who went IN.");
    if (String(change.offId) === String(change.inId)) return fail("The goalie coming off and going in can't be the same.");
    if (!change.period) return fail("Pick the period.");
    if (!change.time) return fail(sheetClockMissing(change) ? `Finish the time — ${sheetClockMissing(change)}.` : "Pick the time left on the clock.");

    const otSeconds = sheetOvertimeSeconds(sheetRows, sheetGoalies);
    const at = gameElapsedSeconds(change.period, parseClockToSeconds(change.time), otSeconds);
    const earlier = sheetGoalieStints(box.lines, otSeconds).filter(stint => stint.time_out);
    const last = earlier[earlier.length - 1];
    if (last && at <= gameElapsedSeconds(last.period, parseClockToSeconds(last.time_out), otSeconds)) {
        return fail(`That's before the last change (${normalizeClockText(last.time_out)} of the ${SHEET_PERIOD_ORDINAL[last.period]}). Check the period and time.`);
    }

    const nextMark = () => Math.max(0, ...box.lines.map(l => l.mark)) + 1;
    const untimed = line => line.timeMin == null && line.timeSec == null;
    const same = (line, id) => String(line.goalieId) === String(id);

    // OFF: the line he's playing on now, else his own printed line if it's
    // still blank, else a new line (he's coming off a second time).
    let offLine = box.lines.find(l => same(l, change.offId) && l.played && untimed(l))
        || box.lines.find(l => same(l, change.offId) && !l.extra && untimed(l));
    if (!offLine) {
        offLine = sheetNewGoalieLine(change.offId, true);
        box.lines.push(offLine);
    }
    Object.assign(offLine, {
        period: change.period,
        timeOut: change.time,
        timeMin: change.timeMin,
        timeSec: change.timeSec
    });

    // IN: circle his own printed line if it's still blank; if he's already
    // used it (he's going back in), he gets a new circled line.
    const inPlaying = box.lines.find(l => same(l, change.inId) && l.played && untimed(l));
    if (!inPlaying) {
        let inLine = box.lines.find(l => same(l, change.inId) && !l.extra && untimed(l));
        if (!inLine) {
            inLine = sheetNewGoalieLine(change.inId, true);
            box.lines.push(inLine);
        }
        inLine.played = true;
        inLine.mark = nextMark();
    }

    box.change = null;
    redrawSheetGoalieBox(side);
    refreshSheetTotals();
    queueSheetGoalieSync(side);
}

// One plain line under the box saying how the box reads, so a goalie
// change written the wrong way round is obvious straight away:
// "In net: #30 McKay until 10:45 of the 2nd, then #1 Rolston".
function sheetGoalieStoryText(stints) {
    if (!stints.some(stint => stint.time_out)) return "";
    const parts = stints.map(stint => {
        const who = sheetGoalieLabel(stint.goalie_id);
        return stint.time_out
            ? `${who} until ${normalizeClockText(stint.time_out)} of the ${SHEET_PERIOD_ORDINAL[stint.period] || stint.period}`
            : who;
    });
    if (stints[stints.length - 1].time_out) parts.push("?");
    return "In net: " + parts.join(", then ");
}

function onSheetGoalieRemove(button) {
    const found = sheetGoalieLineFor(button);
    if (!found || !(found.line.extra || found.line.spare)) return;
    const { side, box, line } = found;

    box.lines.splice(box.lines.indexOf(line), 1);
    redrawSheetGoalieBox(side);
    refreshSheetTotals();
    queueSheetGoalieSync(side);
}

/* ----- "+ Spare goalie": somebody who isn't on this team's roster is in
   net tonight -- a goalie from another team, or a brand new name. He
   counts for this game only and never goes on the team's roster. ----- */

function sheetFullName(player) {
    return player ? `${player.first} ${player.last}`.trim() : "?";
}

function sheetSpareFormHtml(side, box) {
    const taken = p => box.lines.some(line => String(line.goalieId) === String(p.id));
    const goalies = PLAYERS
        .filter(p => isGoaliePosition(p.position) && !taken(p) && !sheetRoster(side).includes(p))
        .sort((a, b) => a.last.localeCompare(b.last));
    const option = p => `<option value="${p.id}">${sheetEsc(sheetFullName(p))}${p.team ? ` – ${sheetEsc(teamName(p.team))}` : ""}</option>`;
    const league = goalies.filter(p => p.team);
    const before = goalies.filter(p => !p.team);

    return `
        <div class="gs-change gs-spare" role="group" aria-label="Spare goalie">
            <div class="gs-change-title">Spare goalie</div>
            <label class="gs-change-field">
                <span class="gs-change-label">Who is it?</span>
                <select class="gs-change-select" data-spare="pick">
                    <option value="">— pick —</option>
                    <option value="new">New name…</option>
                    ${before.length ? `<optgroup label="Spared before">${before.map(option).join("")}</optgroup>` : ""}
                    ${league.length ? `<optgroup label="From another team">${league.map(option).join("")}</optgroup>` : ""}
                </select>
            </label>
            <label class="gs-change-field gs-spare-new" hidden>
                <span class="gs-change-label">His name</span>
                <input type="text" class="gs-spare-input" data-spare="name" maxlength="50" autocomplete="off" autocapitalize="words" placeholder="First and last name">
            </label>
            <p class="gs-change-error"></p>
            <div class="gs-change-actions">
                <button type="button" class="gs-tool-button" data-action="spare-cancel">Cancel</button>
                <button type="button" class="button gs-change-save" data-action="spare-save">Add spare</button>
            </div>
        </div>
    `;
}

function onSheetSpareOpen(button) {
    const boxEl = button.closest(".gs-goalies");
    if (!boxEl || !sheetGoalies) return;
    const side = boxEl.dataset.side;
    if (sheetGoalies[side].readOnly) return;
    sheetGoalies[side].spare = true;
    redrawSheetGoalieBox(side);
    const pick = document.querySelector(`.gs-goalies[data-side="${side}"] [data-spare="pick"]`);
    if (pick) pick.focus();
}

function onSheetSpareCancel(button) {
    const boxEl = button.closest(".gs-goalies");
    if (!boxEl || !sheetGoalies) return;
    sheetGoalies[boxEl.dataset.side].spare = false;
    redrawSheetGoalieBox(boxEl.dataset.side);
}

function onSheetSparePick(control) {
    const form = control.closest(".gs-spare");
    const isNew = control.value === "new";
    form.querySelector(".gs-spare-new").hidden = !isNew;
    form.querySelector(".gs-change-error").textContent = "";
    if (isNew) form.querySelector(".gs-spare-input").focus();
}

// Saves a new spare's name, with no team, and hands back his player
// record. Somebody who has spared before under the same name is reused.
async function sheetCreateSpare(name) {
    const words = name.split(" ");
    const last = words.pop();
    const first = words.join(" ");

    // Practice: he only exists in this page.
    if (SHEET_PRACTICE) {
        return { id: `spare-${++sheetKeySeq}`, first, last, nickname: "", position: "Goalie", team: null, number: null };
    }

    const { data, error } = await supabaseClient.rpc("add_spare_goalie", { p_first: first, p_last: last });
    if (error) throw error;
    return { id: data, first, last, nickname: "", position: "Goalie", team: null, number: null };
}

async function onSheetSpareSave(button) {
    const boxEl = button.closest(".gs-goalies");
    if (!boxEl || !sheetGoalies) return;
    const side = boxEl.dataset.side;
    const goalies = sheetGoalies;
    const box = goalies[side];
    const form = boxEl.querySelector(".gs-spare");
    const fail = message => { form.querySelector(".gs-change-error").textContent = message; };

    const pick = form.querySelector('[data-spare="pick"]').value;
    if (!pick) return fail("Pick a goalie, or New name.");

    let player = pick === "new" ? null : sheetPlayer(pick);
    if (!player) {
        const name = form.querySelector(".gs-spare-input").value.trim().replace(/\s+/g, " ").replace(/\u2019/g, "'");
        if (!name) return fail("Type his name.");
        if (!/^[\p{L}][\p{L}\p{M} .'-]*$/u.test(name)) return fail("Use letters only in his name.");

        button.disabled = true;
        fail("Saving…");
        try {
            player = await sheetCreateSpare(name);
        } catch (error) {
            console.error("Spare goalie save failed:", error);
            button.disabled = false;
            return fail("Not saved. Check the connection and tap Add spare again.");
        }
        const known = sheetPlayer(player.id);
        if (known) player = known;
        else PLAYERS.push(player);

        // Another game's sheet was opened, or the form closed, meanwhile.
        if (goalies !== sheetGoalies || !box.spare) return;
    }

    // Nobody in net yet: he's the starter. Otherwise he waits on his line
    // until a goalie change puts him in.
    const starts = !sheetGoalieStints(box.lines, sheetOvertimeSeconds(sheetRows, sheetGoalies)).length;
    if (!box.lines.some(line => String(line.goalieId) === String(player.id))) {
        const line = sheetNewSpareLine(player.id);
        if (starts) {
            line.played = true;
            line.mark = 1;
        }
        box.lines.push(line);
    }

    box.spare = false;
    redrawSheetGoalieBox(side);
    refreshSheetTotals();
    if (starts) queueSheetGoalieSync(side);
}


/* =========================================
   ROSTER TICKS (who's on the ice)
   ========================================= */

async function onSheetAttendanceChange(checkbox) {
    const game = sheetGame;
    const side = checkbox.dataset.side;
    const playerId = checkbox.dataset.player;
    const attendance = sheetAttendance;
    const checked = checkbox.checked;

    sheetPendingSaves++;
    updateSheetSaveStatus();

    let error;
    if (checked) {
        ({ error } = await sheetDb()
            .from("game_attendance")
            .insert({ game_id: game.id, team_id: sheetSideTeamId(game, side), player_id: playerId }));
    } else {
        ({ error } = await sheetDb()
            .from("game_attendance")
            .delete()
            .eq("game_id", game.id)
            .eq("player_id", playerId));
    }

    sheetPendingSaves--;

    if (error) {
        console.error(error);
        // Put the tick back the way it's actually saved.
        checkbox.checked = !checked;
        alert("That tick didn't save. Check the connection and tap it again.");
    } else if (checked) {
        attendance[side].add(String(playerId));
    } else {
        attendance[side].delete(String(playerId));
    }

    if (attendance === sheetAttendance) {
        const all = document.getElementById(`sheet-roster-all-${side}`);
        if (all) all.innerHTML = sheetRosterAllHtml(side);
    }
    updateSheetSaveStatus();
}

// Ticks (or unticks) the whole roster for one team in a single save.
// Ticking skips anyone already ticked, so two people on the sheet at
// once can't double up a player.
async function setSheetAttendanceAll(side, checked) {
    const game = sheetGame;
    const attendance = sheetAttendance;
    if (!game || !attendance) return false;

    const roster = sheetRoster(side);
    const teamId = sheetSideTeamId(game, side);
    const missing = roster.filter(p => !attendance[side].has(String(p.id)));
    if (checked && !missing.length) return true;

    sheetPendingSaves++;
    updateSheetSaveStatus();

    let error;
    if (checked) {
        ({ error } = await sheetDb()
            .from("game_attendance")
            .upsert(
                missing.map(p => ({ game_id: game.id, team_id: teamId, player_id: p.id })),
                { onConflict: "game_id,player_id", ignoreDuplicates: true }
            ));
    } else {
        ({ error } = await sheetDb()
            .from("game_attendance")
            .delete()
            .eq("game_id", game.id)
            .eq("team_id", teamId));
    }

    sheetPendingSaves--;

    if (error) {
        console.error(error);
        updateSheetSaveStatus();
        alert(checked ? "Couldn't check everyone in. Check the connection and try again." : "Couldn't clear the ticks. Check the connection and try again.");
        return false;
    }

    if (checked) roster.forEach(p => attendance[side].add(String(p.id)));
    else attendance[side].clear();

    if (attendance === sheetAttendance) redrawSheetRoster(side);
    updateSheetSaveStatus();
    return true;
}

// Everyone starts out checked in: on game day (or when the game goes
// live), a team with no ticks yet gets its whole roster ticked, and the
// timekeeper unticks whoever didn't show. Games on a later date are
// left alone so nobody gets a game played before it's played.
async function sheetTickEveryoneByDefault() {
    const game = sheetGame;
    if (!game || !sheetAttendance || game.status === "final") return;
    const gameDay = SHEET_PRACTICE || game.status === "live" || (game.game_date && game.game_date <= todayISO());
    if (!gameDay) return;

    for (const side of SHEET_SIDES) {
        if (game !== sheetGame) return;
        if (sheetAttendance[side].size === 0 && sheetRoster(side).length) {
            await setSheetAttendanceAll(side, true);
        }
    }
}


/* =========================================
   REFEREES
   ========================================= */

// The two refs who worked the game, picked from the league's list. A ref
// who isn't on the list yet is added from the bottom of the drop-down.
// See supabase-migrations/010_game_referees.sql.
const SHEET_REF_SLOTS = ["referee_1_id", "referee_2_id"];
const SHEET_REF_NEW = "__new";

// Always read from the real list (practice too) -- it's only read here.
async function loadSheetReferees() {
    const { data, error } = await supabaseClient
        .from("referees")
        .select("id, name, active")
        .order("name", { ascending: true });

    if (error) {
        console.error("Couldn't load the referees:", error);
        return;
    }
    SHEET_REFEREES = data || [];
}

function sheetRefereeOptionsHtml(selectedId, otherId) {
    const refs = SHEET_REFEREES
        .filter(ref => ref.active || String(ref.id) === String(selectedId))
        .filter(ref => String(ref.id) !== String(otherId) || !otherId)
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name));

    return `<option value=""></option>` +
        refs.map(ref => `<option value="${ref.id}" ${String(ref.id) === String(selectedId) ? "selected" : ""}>${sheetEsc(ref.name)}</option>`).join("") +
        `<option value="${SHEET_REF_NEW}">+ Add a new ref…</option>`;
}

function sheetRefsHtml() {
    const game = sheetGame;
    return `
        <div class="gs-refs" id="sheet-refs">
            ${SHEET_REF_SLOTS.map((slot, i) => {
                const other = game[SHEET_REF_SLOTS[1 - i]];
                return `
                    <label class="gs-ref">
                        <span class="gs-ref-label">Referee</span>
                        <select class="gs-ink gs-ref-select" data-ref="${slot}" aria-label="Referee ${i + 1}">${sheetRefereeOptionsHtml(game[slot], other)}</select>
                    </label>
                `;
            }).join("")}
            <span class="gs-ref-message gs-screen-only" id="sheet-ref-message"></span>
        </div>
    `;
}

function redrawSheetRefs() {
    const el = document.getElementById("sheet-refs");
    if (!el) return;
    const message = document.getElementById("sheet-ref-message").textContent;
    el.outerHTML = sheetRefsHtml();
    document.getElementById("sheet-ref-message").textContent = message;
}

// Adds a ref to the league's list (or finds him if he's on it already).
// In practice he's only kept on this page.
async function sheetAddReferee(name) {
    const existing = SHEET_REFEREES.find(ref => ref.name.toLowerCase() === name.toLowerCase());
    if (existing) {
        if (!existing.active) existing.active = true;
        return existing;
    }

    if (SHEET_PRACTICE) {
        const ref = { id: `practice-${SHEET_REFEREES.length + 1}`, name, active: true };
        SHEET_REFEREES.push(ref);
        return ref;
    }

    const { data, error } = await supabaseClient
        .from("referees")
        .insert({ name })
        .select("id, name, active")
        .single();

    if (error) {
        console.error("Couldn't add the referee:", error);
        // Somebody else just added him: reload the list and use that one.
        await loadSheetReferees();
        return SHEET_REFEREES.find(ref => ref.name.toLowerCase() === name.toLowerCase()) || null;
    }

    if (!SHEET_REFEREES.some(ref => String(ref.id) === String(data.id))) SHEET_REFEREES.push(data);
    return data;
}

async function onSheetRefereeChange(select) {
    const game = sheetGame;
    const slot = select.dataset.ref;
    const message = document.getElementById("sheet-ref-message");
    let value = select.value;

    if (value === SHEET_REF_NEW) {
        const typed = (window.prompt("New referee's name:") || "").trim().replace(/\s+/g, " ");
        if (!typed) {
            redrawSheetRefs();
            return;
        }
        message.textContent = "Adding…";
        const ref = await sheetAddReferee(typed);
        if (game !== sheetGame) return;
        if (!ref) {
            message.textContent = "Couldn't add that ref. Check the connection and try again.";
            redrawSheetRefs();
            return;
        }
        value = String(ref.id);
    }

    const other = SHEET_REF_SLOTS.find(s => s !== slot);
    if (value && String(game[other]) === value) {
        message.textContent = "That ref is already picked.";
        redrawSheetRefs();
        return;
    }

    message.textContent = "Saving…";
    const refId = value ? (SHEET_PRACTICE ? value : Number(value)) : null;
    const { error } = await sheetDb().from("games").update({ [slot]: refId }).eq("id", game.id);

    if (game !== sheetGame) return;
    if (error) {
        console.error(error);
        message.textContent = "Couldn't save the ref. Pick him again.";
        redrawSheetRefs();
        return;
    }

    game[slot] = refId;
    message.textContent = "Saved";
    redrawSheetRefs();
    setTimeout(() => {
        const el = document.getElementById("sheet-ref-message");
        if (el && el.textContent === "Saved") el.textContent = "";
    }, 2000);
}


/* =========================================
   GAME STATUS (start / final / reopen / overtime)
   ========================================= */

async function setSheetGameStatus(updates, failureMessage) {
    const game = sheetGame;
    const message = document.getElementById("sheet-signoff-message");
    message.textContent = "Saving…";

    const { error } = await sheetDb().from("games").update(updates).eq("id", game.id);

    if (error) {
        console.error(error);
        if (game === sheetGame) message.textContent = failureMessage;
        return false;
    }

    Object.assign(game, updates);
    if (game === sheetGame) {
        message.textContent = "";
        refreshSheetStatus();
    }
    await loadSheetGames();
    return true;
}

async function startSheetGame() {
    const ok = await setSheetGameStatus({ status: "live" }, "There was a problem going live.");
    if (ok) await sheetTickEveryoneByDefault();
    return ok;
}

function sheetUnsavedLineCount() {
    let count = SHEET_SIDES.filter(side => sheetGoalies[side].failed || sheetGoalies[side].lines.some(sheetClockMissing)).length;
    SHEET_ROW_KINDS.forEach(kind => {
        SHEET_SIDES.forEach(side => {
            sheetRows[kind][side].forEach(row => {
                if (!sheetRowHasEntry(kind, row)) return;
                // A line saved earlier and not touched since isn't held against the game.
                if (!row.id || row.failed || (row.touched && !sheetRowIsComplete(kind, row))) count++;
            });
        });
    });
    return count;
}

async function finalizeSheetGame() {
    // Let anything still on its way finish first.
    if (sheetPendingSaves > 0) {
        document.getElementById("sheet-signoff-message").textContent = "Still saving — try again in a second.";
        return;
    }

    const unsaved = sheetUnsavedLineCount();
    if (unsaved) {
        alert(`${unsaved} line${unsaved === 1 ? " isn't" : "s aren't"} saved yet (highlighted on the sheet). Finish or erase ${unsaved === 1 ? "it" : "them"} before marking the game final.`);
        return;
    }

    const away = sheetRows.goal.away.filter(row => row.id).length;
    const home = sheetRows.goal.home.filter(row => row.id).length;
    const wentOT = document.getElementById("sheet-went-ot").checked;

    // The score comes from the goals on the sheet. A game with no goals on
    // the sheet only gets 0-0 written if it has no score at all yet, so a
    // score entered on its own in Admin is never wiped out from here.
    const fromSheet = away + home > 0 || sheetGame.away_score == null || sheetGame.home_score == null;
    const summary = `${sheetTeamName("away")} ${fromSheet ? away : sheetGame.away_score}, ` +
        `${sheetTeamName("home")} ${fromSheet ? home : sheetGame.home_score}${wentOT ? " (overtime / shootout)" : ""}`;

    const noGoalie = SHEET_SIDES
        .filter(side => !sheetGoalies[side].readOnly && !sheetGoalies[side].dbRows.length)
        .map(side => `No goalie is marked for ${sheetTeamName(side)} — tap the number of the goalie who played.`);

    if (!confirm(`Mark this game Final?\n\n${summary}\n${noGoalie.length ? "\n" + noGoalie.join("\n") + "\n" : ""}\nYou can still fix the sheet afterward.`)) return;

    const updates = { status: "final", went_ot: wentOT };
    if (fromSheet) {
        updates.away_score = away;
        updates.home_score = home;
    }

    await setSheetGameStatus(updates, "There was a problem marking the game final.");
}

function reopenSheetGame() {
    if (!confirm(SHEET_PRACTICE
        ? "Reopen the practice game?"
        : "Reopen this game? It comes off the standings until it's marked Final again.")) return;
    return setSheetGameStatus({ status: "live" }, "There was a problem reopening the game.");
}

// Before the game's final the overtime box is just a note on the sheet
// (saved when the game's marked final). Once it's final, changing it
// changes the standings, so it's saved straight away.
function onSheetOvertimeChange() {
    if (!sheetGame || sheetGame.status !== "final") return;
    setSheetGameStatus(
        { went_ot: document.getElementById("sheet-went-ot").checked },
        "There was a problem saving the overtime box."
    );
}


/* =========================================
   INIT
   ========================================= */

function setupSheetEvents() {
    const sheet = document.getElementById("sheet");

    sheet.addEventListener("change", event => {
        const target = event.target;
        if (target.dataset.field) onSheetFieldChange(target);
        else if (target.dataset.gfield) onSheetGoalieFieldChange(target);
        else if (target.dataset.action === "attendance") onSheetAttendanceChange(target);
        else if (target.id === "sheet-went-ot") onSheetOvertimeChange();
        else if (target.dataset.ref) onSheetRefereeChange(target);
        else if (target.dataset.chg) onSheetChangeField(target);
        else if (target.dataset.spare === "pick") onSheetSparePick(target);
    });

    sheet.addEventListener("click", event => {
        const retryNote = event.target.closest(".gs-note.is-retry");
        if (retryNote) {
            const el = retryNote.closest(".gs-row");
            const row = sheetFindRow(el.dataset.kind, el.dataset.side, el.dataset.key);
            if (row) retrySheetRow(el.dataset.kind, el.dataset.side, row);
            return;
        }

        const retryGoalies = event.target.closest(".gs-goalie-foot.is-retry");
        if (retryGoalies) {
            queueSheetGoalieSync(retryGoalies.closest(".gs-goalies").dataset.side);
            return;
        }

        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const action = button.dataset.action;
        if (action === "erase") onSheetErase(button);
        else if (action === "row-add") onSheetRowAdd(button);
        else if (action === "goalie-played") onSheetGoaliePlayed(button);
        else if (action === "goalie-add") onSheetGoalieAdd(button);
        else if (action === "goalie-remove") onSheetGoalieRemove(button);
        else if (action === "spare-open") onSheetSpareOpen(button);
        else if (action === "spare-save") onSheetSpareSave(button);
        else if (action === "spare-cancel") onSheetSpareCancel(button);
        else if (action === "change-save") onSheetChangeSave(button);
        else if (action === "change-cancel") onSheetChangeCancel(button);
        else if (action === "show-side") setSheetActiveSide(button.dataset.side);
        else if (action === "attendance-all") setSheetAttendanceAll(button.dataset.side, button.dataset.check === "1");
        else if (action === "start") startSheetGame();
        else if (action === "final") finalizeSheetGame();
        else if (action === "reopen") reopenSheetGame();
    });

    document.getElementById("sheet-save-status").addEventListener("click", event => {
        if (event.target.closest("[data-action='retry-all']")) retryAllSheetRows();
    });

    document.getElementById("sheet-game-select").addEventListener("change", onSheetGameChange);
    document.getElementById("sheet-print-button").addEventListener("click", () => window.print());

    // Don't let the tab be closed with a line still on its way to the database.
    window.addEventListener("beforeunload", event => {
        if (sheetPendingSaves > 0) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
}

async function initSheetPage() {
    const ok = await requireSheetTimekeeper();
    if (!ok) return;

    document.getElementById("sheet-page-content").style.display = "";

    const loaded = await loadLeagueData();
    if (!loaded) {
        console.error("Could not load JOHL data from Supabase.");
        document.getElementById("sheet-empty").textContent = "Couldn't load the league's teams and players. Check the connection and reload the page.";
        return;
    }

    setupSheetPractice();
    setupSheetEvents();
    await loadSheetReferees();
    await loadSheetGames();

    // The practice game opens by itself: there's only the one.
    if (SHEET_PRACTICE && SHEET_GAMES.length) {
        document.getElementById("sheet-game-select").value = String(SHEET_GAMES[0].id);
        await onSheetGameChange();
    }
}

// Note: js/app.js's own DOMContentLoaded listener already runs
// loadLeagueData() for this page (its render calls are no-ops here since
// their elements don't exist); js/header.js builds the header and nav.
document.addEventListener("DOMContentLoaded", () => {
    initSheetPage();
});
