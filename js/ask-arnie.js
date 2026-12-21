/* =========================================
   JORDAN OLDTIMERS HOCKEY LEAGUE
   ASK ARNIE -- chat bubble on every page

   A round Arnie button sits in the bottom-right corner. Tap it and a
   chat panel opens where a logged-in player can ask Arnie Jordan about
   the league: "how many goals do I have?", "when do we play next?",
   standings, leaders, who scored, penalties, goalies, the rules.

   The answers come from the Edge Function ask-arnie
   (supabase-functions/ask-arnie), which works out who's asking from
   their login, reads the score-sheet numbers and has Claude answer in
   Arnie's voice. Logged-out visitors are asked to log in first.

   Loaded by js/header.js on every page that has the shared header
   (left off the Score Sheet, where Tom needs the whole screen). The
   conversation is kept for the browser tab only (sessionStorage).
   ========================================= */

(function () {

    const SKIP_PAGES = ["sheet.html", "login.html", "reset-password.html", "accept-invite.html", "update-password.html"];
    const page = window.location.pathname.split("/").pop() || "index.html";
    if (SKIP_PAGES.includes(page)) return;
    if (document.getElementById("ask-arnie")) return;

    // While Leigh tries it out, only admins see the bubble. Set to false
    // to show it to everyone.
    const ADMINS_ONLY = false;

    const FACE = "recaps/arnie/scene/face.jpg";
    const STORE = "johl_ask_arnie_chat";
    const SEEN = "johl_ask_arnie_seen";

    const STARTERS = [
        "How many goals do I have?",
        "When do we play next?",
        "Where are we in the standings?",
        "Who leads the league in points?",
        "Who's the best goalie so far?",
        "What happens if a game is tied?"
    ];

    let messages = [];
    let busy = false;

    function load() {
        try { messages = JSON.parse(sessionStorage.getItem(STORE) || "[]") || []; } catch (e) { messages = []; }
    }

    function save() {
        try { sessionStorage.setItem(STORE, JSON.stringify(messages.slice(-30))); } catch (e) { /* ignore */ }
    }

    function esc(text) {
        return String(text ?? "")
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    async function session() {
        try {
            if (typeof supabaseClient === "undefined") return null;
            const { data } = await supabaseClient.auth.getSession();
            return data && data.session ? data.session : null;
        } catch (e) {
            return null;
        }
    }

    // -------------------------------------------------
    // STYLES
    // -------------------------------------------------

    function addStyles() {
        const style = document.createElement("style");
        style.id = "ask-arnie-styles";
        style.textContent = `
            #ask-arnie { font-family: Arial, Helvetica, sans-serif; }
            .arnie-fab {
                position: fixed;
                right: 16px;
                bottom: calc(16px + env(safe-area-inset-bottom, 0px));
                z-index: 950;
                display: flex;
                align-items: center;
                gap: 8px;
                background: #071a2b;
                color: #fff;
                border: 2px solid #c8102e;
                border-radius: 999px;
                padding: 4px;
                box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
                cursor: pointer;
                font: bold 15px Arial, Helvetica, sans-serif;
                transition: bottom 0.2s ease, transform 0.15s ease;
            }
            .arnie-fab:hover { transform: translateY(-2px); }
            .arnie-fab img { width: 50px; height: 50px; border-radius: 50%; object-fit: cover; display: block; }
            .arnie-fab .arnie-fab-label { padding-right: 12px; white-space: nowrap; }
            .arnie-fab.compact .arnie-fab-label { display: none; }
            .arnie-fab.raised { bottom: calc(82px + env(safe-area-inset-bottom, 0px)); }

            .arnie-panel {
                position: fixed;
                right: 16px;
                bottom: calc(16px + env(safe-area-inset-bottom, 0px));
                z-index: 960;
                width: min(380px, calc(100vw - 24px));
                height: min(600px, calc(100vh - 100px));
                height: min(600px, calc(100dvh - 100px));
                display: flex;
                flex-direction: column;
                background: #fff;
                border-radius: 12px;
                overflow: hidden;
                box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
                animation: arnie-in 0.2s ease-out;
            }
            .arnie-panel[hidden] { display: none; }
            @keyframes arnie-in {
                from { transform: translateY(16px); opacity: 0; }
                to   { transform: translateY(0);    opacity: 1; }
            }
            @media (max-width: 600px) {
                .arnie-panel {
                    right: 0; left: 0; bottom: 0;
                    width: 100%;
                    height: calc(100vh - 60px);
                    height: calc(100dvh - 60px);
                    border-radius: 14px 14px 0 0;
                }
            }
            .arnie-head {
                display: flex;
                align-items: center;
                gap: 10px;
                background: #071a2b;
                color: #fff;
                padding: 10px 12px;
                border-bottom: 4px solid #c8102e;
            }
            .arnie-head img { width: 42px; height: 42px; border-radius: 50%; object-fit: cover; border: 2px solid #fff; }
            .arnie-head-text { flex: 1; min-width: 0; }
            .arnie-head-text strong { display: block; font-size: 16px; line-height: 1.2; }
            .arnie-head-text span { display: block; font-size: 12px; line-height: 1.3; color: #c9d5df; }
            .arnie-head button {
                background: none; border: 0; color: #c9d5df; cursor: pointer;
                font-size: 13px; padding: 6px 8px; border-radius: 6px;
            }
            .arnie-head button:hover { color: #fff; background: rgba(255,255,255,0.1); }
            .arnie-head .arnie-close { font-size: 26px; line-height: 1; padding: 2px 8px; }

            .arnie-log {
                flex: 1;
                overflow-y: auto;
                padding: 14px 12px;
                background: #f3f5f7;
                display: flex;
                flex-direction: column;
                gap: 10px;
                overscroll-behavior: contain;
            }
            .arnie-msg { display: flex; gap: 8px; align-items: flex-end; max-width: 92%; }
            .arnie-msg img { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
            .arnie-bubble {
                padding: 9px 12px;
                border-radius: 14px;
                font-size: 15px;
                line-height: 1.4;
                white-space: pre-wrap;
                word-wrap: break-word;
            }
            .arnie-msg.arnie .arnie-bubble { background: #fff; color: #17212b; border: 1px solid #dde3e8; border-bottom-left-radius: 4px; }
            .arnie-msg.me { align-self: flex-end; }
            .arnie-msg.me .arnie-bubble { background: #c8102e; color: #fff; border-bottom-right-radius: 4px; }
            .arnie-typing .arnie-bubble { color: #5b6872; font-style: italic; }

            .arnie-starters { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
            .arnie-starters button {
                background: #fff; border: 1px solid #c8102e; color: #c8102e;
                border-radius: 999px; padding: 6px 11px; font-size: 13px; cursor: pointer;
            }
            .arnie-starters button:hover { background: #c8102e; color: #fff; }

            .arnie-login {
                align-self: flex-start;
                background: #c8102e; color: #fff; border: 0; border-radius: 6px;
                padding: 9px 16px; font-weight: bold; font-size: 14px; cursor: pointer; margin-left: 36px;
            }

            .arnie-form {
                display: flex;
                gap: 8px;
                padding: 10px;
                padding-bottom: calc(10px + env(safe-area-inset-bottom, 0px));
                border-top: 1px solid #dde3e8;
                background: #fff;
            }
            .arnie-form input {
                flex: 1;
                min-width: 0;
                border: 1px solid #ccd3d9;
                border-radius: 999px;
                padding: 10px 14px;
                font-size: 16px;
                font-family: inherit;
            }
            .arnie-form input:focus { outline: 2px solid #071a2b; outline-offset: -1px; }
            .arnie-form button {
                background: #071a2b; color: #fff; border: 0; border-radius: 999px;
                padding: 0 16px; font-weight: bold; font-size: 14px; cursor: pointer;
            }
            .arnie-form button:disabled, .arnie-form input:disabled { opacity: 0.5; cursor: default; }
            .arnie-note { font-size: 11px; color: #7b8790; text-align: center; padding: 0 10px 6px; background: #fff; }
        `;
        document.head.appendChild(style);
    }

    // -------------------------------------------------
    // MARKUP
    // -------------------------------------------------

    function build() {
        const root = document.createElement("div");
        root.id = "ask-arnie";
        root.innerHTML = `
            <button class="arnie-fab" type="button" aria-label="Ask Arnie">
                <img src="${FACE}" alt="">
                <span class="arnie-fab-label">Ask Arnie</span>
            </button>
            <section class="arnie-panel" hidden role="dialog" aria-label="Ask Arnie">
                <div class="arnie-head">
                    <img src="${FACE}" alt="Arnie Jordan">
                    <div class="arnie-head-text">
                        <strong>Ask Arnie</strong>
                        <span>Stats, schedule and rules from row three</span>
                    </div>
                    <button type="button" class="arnie-clear" title="Start over">New chat</button>
                    <button type="button" class="arnie-close" aria-label="Close">&times;</button>
                </div>
                <div class="arnie-log" aria-live="polite"></div>
                <form class="arnie-form" autocomplete="off">
                    <input type="text" maxlength="400" placeholder="Ask Arnie anything about the league..." aria-label="Your question">
                    <button type="submit">Ask</button>
                </form>
                <div class="arnie-note">Arnie reads the score sheets. If a number looks off, let the league know.</div>
            </section>
        `;
        document.body.appendChild(root);
        return root;
    }

    // -------------------------------------------------
    // CHAT
    // -------------------------------------------------

    let root, fab, panel, log, form, input, sendButton;

    function bubble(role, text, extraClass) {
        const row = document.createElement("div");
        row.className = `arnie-msg ${role === "user" ? "me" : "arnie"} ${extraClass || ""}`;
        row.innerHTML = role === "user"
            ? `<div class="arnie-bubble">${esc(text)}</div>`
            : `<img src="${FACE}" alt=""><div class="arnie-bubble">${esc(text)}</div>`;
        log.appendChild(row);
        return row;
    }

    function scrollDown() {
        log.scrollTop = log.scrollHeight;
    }

    async function render() {
        log.innerHTML = "";
        const s = await session();

        if (!s) {
            bubble("assistant", "Hey there! Arnie Jordan here, row three, hot dog in hand. Log in and I'll tell you your goals, when you play next, where your team sits, all of it.");
            const loginButton = document.createElement("button");
            loginButton.type = "button";
            loginButton.className = "arnie-login";
            loginButton.textContent = "Log in";
            loginButton.addEventListener("click", openLogin);
            log.appendChild(loginButton);
            input.disabled = true;
            sendButton.disabled = true;
            return;
        }

        input.disabled = false;
        sendButton.disabled = false;

        if (!messages.length) {
            bubble("assistant", "Arnie Jordan here, live from row three! Ask me about your stats, when you play, the standings, who's leading the league, or the rules. I've got my notebook right here. Mostly.");
            const starters = document.createElement("div");
            starters.className = "arnie-starters";
            STARTERS.forEach(q => {
                const b = document.createElement("button");
                b.type = "button";
                b.textContent = q;
                b.addEventListener("click", () => ask(q));
                starters.appendChild(b);
            });
            log.appendChild(starters);
        } else {
            messages.forEach(m => bubble(m.role, m.content));
        }
        scrollDown();
    }

    async function ask(question) {
        question = String(question || "").trim();
        if (!question || busy) return;

        const s = await session();
        if (!s) { render(); return; }

        busy = true;
        input.value = "";
        input.disabled = true;
        sendButton.disabled = true;

        const starters = log.querySelector(".arnie-starters");
        if (starters) starters.remove();

        const history = messages.slice(-8);
        messages.push({ role: "user", content: question });
        bubble("user", question);
        const typing = bubble("assistant", "Arnie's flipping through his notebook...", "arnie-typing");
        scrollDown();

        let answer = "";
        try {
            const { data, error } = await supabaseClient.functions.invoke("ask-arnie", {
                body: { question, history }
            });
            if (error) {
                let detail = null;
                try { detail = error.context ? await error.context.json() : null; } catch (e) { /* ignore */ }
                answer = (detail && detail.answer) || "Sorry bud, I dropped my notebook under the bleachers. Try me again in a second.";
            } else {
                answer = (data && data.answer) || "Huh. I had it a second ago. Ask me again?";
            }
        } catch (e) {
            answer = "Sorry bud, the arena Wi-Fi's acting up. Try me again in a second.";
        }

        typing.remove();
        messages.push({ role: "assistant", content: answer });
        save();
        bubble("assistant", answer);
        scrollDown();

        busy = false;
        input.disabled = false;
        sendButton.disabled = false;
        if (window.matchMedia("(min-width: 601px)").matches) input.focus();
    }

    // Opens the site's own login dropdown (js/app.js), opening the phone
    // menu first if the Login link is tucked away inside it.
    function openLogin(event) {
        if (event) { event.preventDefault(); event.stopPropagation(); }
        closePanel();
        window.scrollTo({ top: 0, behavior: "smooth" });

        const link = document.getElementById("nav-login-link");
        if (!link) { window.location.href = "index.html?login=1"; return; }

        const toggle = document.getElementById("nav-toggle");
        const nav = document.getElementById("site-nav");
        const hidden = !link.offsetParent || link.getBoundingClientRect().width === 0;
        if (hidden && toggle && nav && !nav.classList.contains("open")) toggle.click();

        setTimeout(() => link.click(), hidden ? 250 : 50);
    }

    function openPanel() {
        panel.hidden = false;
        fab.style.display = "none";
        try { localStorage.setItem(SEEN, "1"); } catch (e) { /* ignore */ }
        render().then(() => {
            if (!input.disabled && window.matchMedia("(min-width: 601px)").matches) input.focus();
        });
    }

    function closePanel() {
        panel.hidden = true;
        fab.style.display = "";
        fab.classList.add("compact");
    }

    // Moves the button up out of the way while the "Install the app"
    // pill (js/install.js) is showing in the same corner.
    function watchInstallPill() {
        const check = () => fab.classList.toggle("raised", !!document.querySelector(".johl-install"));
        check();
        new MutationObserver(check).observe(document.body, { childList: true });
    }

    async function isAdmin() {
        const s = await session();
        if (!s) return false;
        try {
            const { data } = await supabaseClient.from("profiles").select("is_admin").eq("id", s.user.id).single();
            return !!(data && data.is_admin);
        } catch (e) {
            return false;
        }
    }

    async function start() {
        if (typeof supabaseClient === "undefined") return;
        if (ADMINS_ONLY && !(await isAdmin())) return;
        load();
        addStyles();
        root = build();
        fab = root.querySelector(".arnie-fab");
        panel = root.querySelector(".arnie-panel");
        log = root.querySelector(".arnie-log");
        form = root.querySelector(".arnie-form");
        input = form.querySelector("input");
        sendButton = form.querySelector("button");

        // Show the "Ask Arnie" label until they've opened it once.
        let seen = false;
        try { seen = localStorage.getItem(SEEN) === "1"; } catch (e) { /* ignore */ }
        if (seen) fab.classList.add("compact");

        fab.addEventListener("click", openPanel);
        root.querySelector(".arnie-close").addEventListener("click", closePanel);
        root.querySelector(".arnie-clear").addEventListener("click", () => {
            messages = [];
            save();
            render();
        });
        form.addEventListener("submit", event => {
            event.preventDefault();
            ask(input.value);
        });
        document.addEventListener("keydown", event => {
            if (event.key === "Escape" && !panel.hidden) closePanel();
        });

        try {
            supabaseClient.auth.onAuthStateChange(() => {
                if (!panel.hidden) render();
            });
        } catch (e) { /* ignore */ }

        watchInstallPill();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", start);
    } else {
        start();
    }

})();
