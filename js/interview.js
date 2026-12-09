/* =========================================
   JORDAN OLDTIMERS HOCKEY LEAGUE
   TALK TO ARNIE (interview.html) -- post-game interviews

   1. The player signs in (the login tells us his name and team).
   2. Arnie asks him one question, built from that night's score sheet
      (public.interview_me in supabase-migrations/016_post_game_interviews.sql),
      out loud with the phone's own voice and on screen.
   3. He answers into the phone for up to 30 seconds. "Done" (or saying
      "end interview", where the phone's browser can listen for it) stops
      it early; at five seconds left Arnie counts him down.
   4. He hears it back, then sends it. The clip goes to the private
      "interviews" bucket and public.save_interview() lists it.
   5. He can do a follow-up (up to five a night) or delete his own clip
      until it's been approved.

   Clips stay private until Leigh approves the week's report; the Monday
   report task listens to them and suggests the best (tools/recap/README.md).

   Admins can open interview.html?date=YYYY-MM-DD any time to try it out;
   those clips are marked as tests and never go in a report.
   ========================================= */

const IV_SECONDS = 30;
const IV_COUNTDOWN = 5;
const IV_MAX_PER_NIGHT = 5;

let IV = {
    me: null,          // from interview_me()
    userId: null,
    date: null,
    question: "",
    recorder: null,
    stream: null,
    chunks: [],
    mime: "",
    blob: null,
    seconds: 0,
    timer: null,
    listener: null,
    startedAt: 0,
};

function ivEsc(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function ivRoot() {
    return document.getElementById("interview");
}

function ivFace() {
    return `<img class="interview-face" src="recaps/arnie/scene/face.jpg" alt="Arnie Jordan" width="64" height="64">`;
}

function ivName() {
    const p = IV.me && IV.me.player;
    if (!p) return "pal";
    return (p.nickname && p.nickname.trim()) || p.first || "pal";
}

function ivIsIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}


/* -----------------------------------------
   ARNIE'S QUESTION, from what the score sheet says this player did.
   The first interview of the night gets the most interesting one; a
   follow-up gets the next, then an open floor.
   ----------------------------------------- */

function ivQuestions() {
    const name = ivName();
    const team = (IV.me.player && IV.me.player.team) || "your team";
    const g = IV.me.game;
    const list = [];

    if (g && g.status === "final") {
        const won = g.us > g.them, lost = g.us < g.them;
        const score = `${g.us} to ${g.them}`;
        const so = g.shootout ? " in a shootout" : "";
        const pen = (g.penalties || [])[0];

        if (g.goalie) {
            list.push(won
                ? `You were between the pipes for the win over the ${g.opponent}, ${score}${so}. What was working back there?`
                : lost
                    ? `Tough night in net. The ${g.opponent} put ${g.them} in. Be honest: do we blame the goalie, or the fellas in front of him?`
                    : `A ${score} tie with the ${g.opponent}, and you were in net. What was the toughest save of the night?`);
        }
        if (g.shootout_goal) list.push(`You scored in the shootout! What was going through your head on the way in?`);
        if (g.goals >= 3) list.push(`A hat trick, ${name}! ${g.goals} goals. Which one was the prettiest?`);
        else if (g.goals === 2) list.push(`Two goals! Walk me through the better one.`);
        else if (g.goals === 1) list.push(`You lit the lamp. Tell me about that goal.`);
        if (pen) list.push(`I see you spent some time in the box${pen.infraction ? ` for ${String(pen.infraction).toLowerCase()}` : ""}. Let's hear your side of the story.`);
        if (g.assists >= 2) list.push(`${g.assists} assists. Who owes you a coffee?`);
        else if (g.assists === 1) list.push(`You set up a goal. Who did you feed, and did he say thanks?`);
        list.push(won
            ? `The ${team} beat the ${g.opponent} ${score}${so}. What was the difference?`
            : lost
                ? `Tough one, ${score} to the ${g.opponent}. What happened out there?`
                : `A ${score} tie with the ${g.opponent}. Who should have won it?`);
    } else {
        list.push(`What did you think of the game?`);
    }

    list.push(`Got more for me? The floor's all yours.`);
    list.push(`Anybody you want to chirp, or tip your hat to? Go ahead.`);
    return list;
}

function ivPickQuestion() {
    const list = ivQuestions();
    const n = Math.min(IV.me.count || 0, list.length - 1);
    const q = list[n];
    const greet = (IV.me.count || 0) > 0
        ? `Back for more, ${ivName()}!`
        : `Well, hey there, ${ivName()} from the ${(IV.me.player && IV.me.player.team) || "league"}!`;
    return { greet, q };
}

function ivSay(text) {
    try {
        if (!("speechSynthesis" in window)) return;
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        const voices = window.speechSynthesis.getVoices();
        const voice = voices.find(v => /en[-_]CA/i.test(v.lang) && /daniel|nathan|liam/i.test(v.name))
            || voices.find(v => /en[-_](CA|US|GB)/i.test(v.lang) && /daniel|fred|alex|nathan|aaron|tom/i.test(v.name))
            || voices.find(v => /^en/i.test(v.lang));
        if (voice) u.voice = voice;
        u.rate = 1.0;
        u.pitch = 0.9;
        window.speechSynthesis.speak(u);
    } catch (error) {
        console.warn("Arnie lost his voice:", error);
    }
}

function ivHush() {
    try { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); } catch (e) {}
}


/* -----------------------------------------
   SCREENS
   ----------------------------------------- */

function ivMessage(title, body, actions = "") {
    ivRoot().innerHTML = `
        <div class="interview-card">
            <div class="interview-arnie">${ivFace()}<div><strong>Arnie Jordan</strong><span>Rinkside Report</span></div></div>
            <h3>${title}</h3>
            <p class="interview-lead">${body}</p>
            ${actions ? `<div class="interview-actions">${actions}</div>` : ""}
        </div>
        ${ivMyClipsHolder()}
    `;
    ivLoadMyClips();
}

function ivTestBanner() {
    if (!IV.me || !IV.me.test) return "";
    return `<p class="interview-test"><strong>Test mode</strong> (admins only). This clip is for trying it out and won't go in a report.</p>`;
}

function ivReadyScreen() {
    const { greet, q } = ivPickQuestion();
    IV.question = q;
    const night = IV.me.date ? formatDateISO(IV.me.date) : "";
    ivRoot().innerHTML = `
        <div class="interview-card">
            ${ivTestBanner()}
            <p class="eyebrow">${ivEsc(night)}</p>
            <div class="interview-arnie">${ivFace()}<div><strong>Arnie Jordan</strong><span>Rinkside Report</span></div></div>
            <p class="interview-bubble">"${ivEsc(greet)} ${ivEsc(q)}"</p>
            <ul class="interview-tips">
                <li>You get ${IV_SECONDS} seconds. Hold the phone close and talk right into it.</li>
                <li>Tap <strong>Done</strong> when you've said your piece${ivCanListen() ? `, or just say <strong>"end interview"</strong>` : ""}.</li>
                <li>Keep it about the hockey. Chirps welcome.</li>
            </ul>
            <div class="interview-actions">
                <button type="button" class="interview-btn is-primary" id="iv-start">&#127908; Start talking</button>
                <button type="button" class="interview-btn" id="iv-hear">&#128264; Hear Arnie ask</button>
            </div>
        </div>
        ${ivMyClipsHolder()}
    `;
    document.getElementById("iv-hear").addEventListener("click", () => ivSay(`${greet} ${q}`));
    document.getElementById("iv-start").addEventListener("click", ivStartRecording);
    ivLoadMyClips();
}

function ivRecordingScreen() {
    ivRoot().innerHTML = `
        <div class="interview-card is-recording">
            ${ivTestBanner()}
            <div class="interview-arnie">${ivFace()}<div><strong>Arnie Jordan</strong><span>is listening…</span></div></div>
            <p class="interview-bubble is-small">"${ivEsc(IV.question)}"</p>
            <div class="interview-clock" role="timer" aria-label="Seconds left">
                <span id="iv-clock">${IV_SECONDS}</span>
            </div>
            <p class="interview-rec"><span class="interview-dot" aria-hidden="true"></span> Recording</p>
            <div class="interview-actions">
                <button type="button" class="interview-btn is-primary" id="iv-done">Done</button>
            </div>
            ${ivCanListen() ? `<p class="interview-hint">Or say "end interview".</p>` : ""}
        </div>
    `;
    document.getElementById("iv-done").addEventListener("click", () => ivStopRecording("done"));
    ivRoot().scrollIntoView({ block: "start", behavior: "smooth" });
}

function ivReviewScreen() {
    const url = URL.createObjectURL(IV.blob);
    ivRoot().innerHTML = `
        <div class="interview-card">
            ${ivTestBanner()}
            <div class="interview-arnie">${ivFace()}<div><strong>Arnie Jordan</strong><span>Rinkside Report</span></div></div>
            <h3>How'd that sound?</h3>
            <audio class="interview-audio" controls src="${url}"></audio>
            <p class="interview-lead">${Math.round(IV.seconds)} seconds. Send it to Arnie, or have another go.</p>
            <div class="interview-actions">
                <button type="button" class="interview-btn is-primary" id="iv-send">Send to Arnie</button>
                <button type="button" class="interview-btn" id="iv-again">Re-record</button>
            </div>
            <p class="interview-error" id="iv-error" hidden></p>
        </div>
    `;
    document.getElementById("iv-send").addEventListener("click", ivSend);
    document.getElementById("iv-again").addEventListener("click", () => {
        IV.blob = null;
        ivReadyScreen();
    });
}

function ivSentScreen() {
    const more = (IV.me.count || 0) < IV_MAX_PER_NIGHT;
    const wrap = [
        `That's a wrap, ${ivName()}! I'll be chewing on that for the next Rinkside Report.`,
        `Got it, ${ivName()}. That's going straight in the notebook. Well, next to the coffee stain.`,
        `Thanks, ${ivName()}! Pure gold. Or at least bronze.`,
    ][(IV.me.count || 1) % 3];
    ivMessage(
        "Interview's in!",
        `"${ivEsc(wrap)}" It goes to Leigh first. If it makes the report, it'll play under it on the site.`,
        `${more ? `<button type="button" class="interview-btn is-primary" id="iv-more">Got more? Do a follow-up</button>` : ""}
         <a class="interview-btn" href="recaps.html">Back to the Rinkside Report</a>`
    );
    const btn = document.getElementById("iv-more");
    if (btn) btn.addEventListener("click", ivReadyScreen);
}


/* -----------------------------------------
   RECORDING
   ----------------------------------------- */

function ivPickMime() {
    if (typeof MediaRecorder === "undefined") return "";
    const options = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus", "audio/aac"];
    return options.find(type => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(type)) || "";
}

function ivCanListen() {
    // Listening for "end interview" while recording fights over the
    // microphone on iPhones, so there it's the Done button only.
    return !ivIsIOS() && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

async function ivStartRecording() {
    ivHush();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
        ivMessage("This browser can't record", "Try again in Safari on an iPhone or Chrome on Android, with the latest updates.",
            `<a class="interview-btn" href="recaps.html">Back to the Rinkside Report</a>`);
        return;
    }

    try {
        IV.stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
    } catch (error) {
        console.error("No microphone:", error);
        ivMessage("Arnie can't hear you",
            "Your phone said no to the microphone. Allow the microphone for jordanohl.ca in your browser's settings, then try again.",
            `<button type="button" class="interview-btn is-primary" id="iv-retry">Try again</button>`);
        document.getElementById("iv-retry").addEventListener("click", ivReadyScreen);
        return;
    }

    const wanted = ivPickMime();
    try {
        IV.recorder = wanted
            ? new MediaRecorder(IV.stream, { mimeType: wanted, audioBitsPerSecond: 48000 })
            : new MediaRecorder(IV.stream);
    } catch (error) {
        IV.recorder = new MediaRecorder(IV.stream);
    }
    IV.mime = (IV.recorder.mimeType || wanted || "audio/webm");
    IV.chunks = [];
    IV.recorder.ondataavailable = event => { if (event.data && event.data.size) IV.chunks.push(event.data); };
    IV.recorder.onstop = ivRecorderStopped;

    // If the phone takes the microphone away (a call, another app), keep what we have.
    IV.stream.getAudioTracks().forEach(track => track.addEventListener("ended", () => ivStopRecording("lost")));

    ivRecordingScreen();
    IV.recorder.start(1000);
    IV.startedAt = Date.now();
    ivTick();
    IV.timer = setInterval(ivTick, 200);
    ivListenForEnd();
}

function ivTick() {
    const left = Math.max(0, IV_SECONDS - (Date.now() - IV.startedAt) / 1000);
    const whole = Math.ceil(left);
    const clock = document.getElementById("iv-clock");
    if (clock) clock.textContent = whole;

    const box = clock && clock.parentElement;
    if (box && whole <= IV_COUNTDOWN && whole > 0) {
        if (box.dataset.n !== String(whole)) {
            box.dataset.n = String(whole);
            box.classList.add("is-final");
            box.classList.remove("is-pop");
            void box.offsetWidth;
            box.classList.add("is-pop");
            try { if (navigator.vibrate) navigator.vibrate(60); } catch (e) {}
        }
    }

    if (left <= 0) ivStopRecording("time");
}

function ivListenForEnd() {
    if (!ivCanListen()) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    try {
        const rec = new Recognition();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = "en-CA";
        rec.onresult = event => {
            for (let i = event.resultIndex; i < event.results.length; i++) {
                const said = (event.results[i][0] && event.results[i][0].transcript || "").toLowerCase();
                if (/\bend (the |this )?interview\b/.test(said)) {
                    ivStopRecording("voice");
                    return;
                }
            }
        };
        rec.onerror = () => {};
        rec.onend = () => {
            // It stops on its own after a pause; keep listening while we record.
            if (IV.listener === rec && IV.recorder && IV.recorder.state === "recording") {
                try { rec.start(); } catch (e) {}
            }
        };
        IV.listener = rec;
        rec.start();
    } catch (error) {
        IV.listener = null;
    }
}

function ivStopRecording(why) {
    if (IV.timer) { clearInterval(IV.timer); IV.timer = null; }
    const rec = IV.listener;
    IV.listener = null;
    if (rec) { try { rec.abort(); } catch (e) {} }
    if (IV.recorder && IV.recorder.state !== "inactive") {
        IV.seconds = Math.min(IV_SECONDS, (Date.now() - IV.startedAt) / 1000);
        try { IV.recorder.stop(); } catch (e) { ivRecorderStopped(); }
    }
}

function ivRecorderStopped() {
    if (IV.stream) {
        IV.stream.getTracks().forEach(track => track.stop());
        IV.stream = null;
    }
    const type = IV.mime.split(";")[0] || "audio/webm";
    IV.blob = new Blob(IV.chunks, { type });
    IV.chunks = [];

    if (IV.seconds < 2 || IV.blob.size < 1000) {
        ivMessage("That was a quick one!", "Arnie didn't catch anything. Give it another go and talk right into the phone.",
            `<button type="button" class="interview-btn is-primary" id="iv-retry">Try again</button>`);
        document.getElementById("iv-retry").addEventListener("click", ivReadyScreen);
        return;
    }
    ivReviewScreen();
}


/* -----------------------------------------
   SENDING
   ----------------------------------------- */

function ivExt(type) {
    if (/mp4|m4a|aac/.test(type)) return "m4a";
    if (/ogg/.test(type)) return "ogg";
    if (/mpeg/.test(type)) return "mp3";
    return "webm";
}

async function ivSend() {
    const send = document.getElementById("iv-send");
    const again = document.getElementById("iv-again");
    const error = document.getElementById("iv-error");
    send.disabled = true; again.disabled = true;
    send.textContent = "Sending…";
    error.hidden = true;

    let type = IV.blob.type || "audio/webm";
    if (type === "audio/aac" || type === "audio/x-m4a") type = "audio/mp4";
    const path = `${IV.userId}/${IV.me.date}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ivExt(type)}`;

    const up = await supabaseClient.storage.from("interviews").upload(path, IV.blob, { contentType: type, upsert: false });
    if (up.error) {
        console.error("Upload failed:", up.error);
        ivSendFailed("That didn't upload. Check you've got a signal and try again.");
        return;
    }

    const { data, error: saveError } = await supabaseClient.rpc("save_interview", {
        p_date: IV.me.date,
        p_path: path,
        p_mime: type,
        p_seconds: Math.round(IV.seconds * 10) / 10,
        p_question: IV.question,
    });

    if (saveError || !data || !data.ok) {
        console.error("Save failed:", saveError);
        await supabaseClient.storage.from("interviews").remove([path]);
        ivSendFailed((saveError && saveError.message) || "That didn't save. Try again in a minute.");
        return;
    }

    IV.me.count = (IV.me.count || 0) + 1;
    IV.blob = null;
    ivSentScreen();
}

function ivSendFailed(text) {
    const send = document.getElementById("iv-send");
    const again = document.getElementById("iv-again");
    const error = document.getElementById("iv-error");
    if (send) { send.disabled = false; send.textContent = "Send to Arnie"; }
    if (again) again.disabled = false;
    if (error) { error.textContent = text; error.hidden = false; }
}


/* -----------------------------------------
   HIS OWN CLIPS FROM THIS NIGHT: play, and delete any not yet approved.
   ----------------------------------------- */

function ivMyClipsHolder() {
    return `<div class="interview-mine" id="iv-mine"></div>`;
}

async function ivLoadMyClips() {
    const holder = document.getElementById("iv-mine");
    if (!holder || !IV.userId || !IV.me || !IV.me.date) return;

    const { data, error } = await supabaseClient
        .from("game_interviews")
        .select("id, question, audio_path, seconds, status, created_at")
        .eq("author_id", IV.userId)
        .eq("game_date", IV.me.date)
        .order("created_at", { ascending: true });

    if (error || !data || !data.length) { holder.innerHTML = ""; return; }

    const statusText = { new: "Waiting for Leigh", picked: "Arnie picked it!", shown: "On the site", hidden: "Not used" };
    holder.innerHTML = `
        <h4>Your interviews from this night</h4>
        <ol class="interview-mine-list">
            ${data.map(row => `
                <li data-id="${row.id}" data-path="${ivEsc(row.audio_path)}">
                    <div class="interview-mine-head">
                        <strong>${Math.round(row.seconds || 0)} sec</strong>
                        <span>${ivEsc(statusText[row.status] || row.status)}</span>
                        <button type="button" class="interview-mine-play">Play</button>
                        ${row.status === "new" ? `<button type="button" class="interview-mine-delete">Delete</button>` : ""}
                    </div>
                    <p>${ivEsc(row.question)}</p>
                </li>
            `).join("")}
        </ol>
    `;

    holder.onclick = async event => {
        const item = event.target.closest("li[data-id]");
        if (!item) return;

        if (event.target.closest(".interview-mine-play")) {
            const { data: signed, error: signError } = await supabaseClient.storage
                .from("interviews").createSignedUrl(item.dataset.path, 600);
            if (signError || !signed) { alert("Couldn't load that clip right now."); return; }
            let player = item.querySelector("audio");
            if (!player) {
                player = document.createElement("audio");
                player.controls = true;
                player.className = "interview-audio";
                item.appendChild(player);
            }
            player.src = signed.signedUrl;
            player.play().catch(() => {});
        }

        if (event.target.closest(".interview-mine-delete")) {
            if (!confirm("Delete this interview?")) return;
            const { error: delError } = await supabaseClient.from("game_interviews").delete().eq("id", item.dataset.id);
            if (delError) { alert("Couldn't delete it right now."); return; }
            await supabaseClient.storage.from("interviews").remove([item.dataset.path]);
            IV.me.count = Math.max(0, (IV.me.count || 1) - 1);
            item.remove();
            if (!holder.querySelector("li")) holder.innerHTML = "";
        }
    };
}


/* -----------------------------------------
   START: who's signed in, and is there a game night to talk about?
   ----------------------------------------- */

async function ivReportAlreadyOut(date) {
    try {
        const response = await fetch("recaps/recaps.json", { cache: "no-store" });
        if (!response.ok) return false;
        const data = await response.json();
        return (data.recaps || []).some(recap => recap.date === date && !recap.draft);
    } catch (error) {
        return false;
    }
}

async function startInterview() {
    const root = ivRoot();
    if (!root) return;

    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session) {
        ivMessage("Sign in to talk to Arnie",
            "Arnie needs to know who he's talking to. Sign in with your league login and you'll come right back here.",
            `<a class="interview-btn is-primary" href="index.html?login=1&redirect=interview.html">Sign in</a>`);
        return;
    }
    IV.userId = session.user.id;

    const params = new URLSearchParams(location.search);
    const asked = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") || "") ? params.get("date") : null;

    const { data, error } = await supabaseClient.rpc("interview_me", { p_date: asked });
    if (error || !data) {
        console.error("interview_me failed:", error);
        ivMessage("Arnie's stuck in traffic", "Interviews couldn't load right now. Try again in a minute.");
        return;
    }
    IV.me = data;

    if (!data.player) {
        ivMessage("Arnie can't find you on a roster",
            "Your login isn't matched to a player on this season's roster. Let Leigh know and he'll sort it out.");
        return;
    }

    if (!data.date) {
        ivMessage(`Hang tight, ${ivEsc(ivName())}`,
            "Interviews open when the puck drops on the next game night, and stay open until Arnie's report is out. See you at the rink!",
            `<a class="interview-btn" href="recaps.html">Watch the Rinkside Report</a>`);
        return;
    }

    if (!data.is_admin) {
        if (!data.game) {
            ivMessage(`No game for the ${ivEsc(data.player.team || "team")} that night`,
                `Interviews are for the fellas who played on ${ivEsc(formatDateISO(data.date))}. Catch Arnie after your next game!`,
                `<a class="interview-btn" href="recaps.html">Watch the Rinkside Report</a>`);
            return;
        }
        if (await ivReportAlreadyOut(data.date)) {
            ivMessage("Arnie's report is already out",
                "He's filed his notes for that night. Interviews open again at the next game night. In the meantime, leave a comment under the report!",
                `<a class="interview-btn is-primary" href="recaps.html">Watch the Rinkside Report</a>`);
            return;
        }
    }

    if ((data.count || 0) >= IV_MAX_PER_NIGHT) {
        ivMessage(`Arnie's notebook is full, ${ivEsc(ivName())}`,
            `That's ${IV_MAX_PER_NIGHT} interviews for this game night. Catch him after the next one!`,
            `<a class="interview-btn" href="recaps.html">Back to the Rinkside Report</a>`);
        return;
    }

    ivReadyScreen();
}

document.addEventListener("DOMContentLoaded", startInterview);
