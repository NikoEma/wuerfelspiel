// Lädt den ECHTEN Spielcode aus index.html in eine DOM-Attrappe (jsdom),
// ersetzt Grafik, Sound und Pergament-Klicks durch Platzhalter und lässt die Zeit virtuell laufen.
// So gelten in der Simulation exakt dieselben Regeln wie im Spiel.
const fs = require('fs');
const { JSDOM } = require('jsdom');

function loadEngine(htmlPath) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    const m = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/);
    if (!m) throw new Error('Spielskript nicht gefunden');
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="gameContainer"></div><div id="scrollOverlay"><div id="scrollText"></div></div></body></html>',
        { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: false });
    const w = dom.window;

    // ---- Virtuelle Zeit ----
    let now = 0, seq = 0;
    const timers = new Map();
    w.setTimeout = (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + (ms || 0), every: 0, runs: 0 }); return id; };
    w.setInterval = (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: now + (ms || 1), every: ms || 1, runs: 0 }); return id; };
    w.clearTimeout = w.clearInterval = (id) => { timers.delete(id); };
    w.requestAnimationFrame = (fn) => w.setTimeout(fn, 16);
    w.AudioContext = w.webkitAudioContext = undefined;
    w.Date.now = () => now;
    w.confirm = () => true; w.alert = () => {};

    function runTimers(limit = 100000) {
        let steps = 0;
        while (timers.size > 0 && steps++ < limit) {
            let nextId = null, next = null;
            for (const [id, t] of timers) if (!next || t.at < next.at || (t.at === next.at && id < nextId)) { next = t; nextId = id; }
            now = Math.max(now, next.at);
            if (next.every) {
                next.at = now + next.every; next.runs++;
                if (next.runs > 500) timers.delete(nextId); // Endlos-Intervalle (Effekte) abschneiden
            } else timers.delete(nextId);
            try { next.fn(); } catch (e) { if (!w.__errors) w.__errors = []; w.__errors.push(String(e && e.stack || e)); }
        }
    }

    // Spielskript ausführen; die letzte Zeile "game.render()" ist harmlos
    w.eval(m[1] + '\n;window.game = game;');

    // ---- Attrappen nach dem Laden ----
    w.eval(`
        Game.prototype.render = function() {};
        Game.prototype.showScreenShake = function() {};
        Game.prototype.showSparkles = function() {};
        Game.prototype.showHealEffect = function() {};
        window.__scrolls = [];
        showScroll = function(text) { if (window.__keepScrolls) __scrolls.push(String(text)); };
        afterScroll = function(cb) { setTimeout(cb, 0); };
        showCoinFlip = function(name, cb) { setTimeout(cb, 0); };
        Music.play = function() {}; Music.stop = function() {};
        for (var k in SFX) if (typeof SFX[k] === 'function') SFX[k] = function() {};
        saveMetaData = function() {};
    `);
    runTimers();
    return { w, game: w.game, runTimers, CharacterType: w.eval('CharacterType'), GameState: w.eval('GameState'),
             Difficulty: w.eval('Difficulty'), scoreCombo: w.eval('typeof scoreCombo === "function" ? scoreCombo : null') || fallbackScore, now: () => now };
}

// Für ältere Spielstände ohne scoreCombo (nur für den Vergleich mit dem Original)
function fallbackScore(vals) {
    vals = vals.filter(v => v > 0); const c = {}; vals.forEach(v => c[v] = (c[v] || 0) + 1);
    const k = Object.keys(c), mx = Math.max(0, ...Object.values(c)), u = k.map(Number).sort((a, b) => a - b);
    let ss = false; for (let i = 0; i + 4 < u.length; i++) if (u[i + 4] - u[i] === 4) ss = true;
    if (mx >= 6) return { sp: 18 }; if (u.length === 6) return { sp: 10 }; if (ss) return { sp: 6 }; if (mx >= 4) return { sp: 5 }; if (mx >= 3) return { sp: 3 };
    if (vals.length === 4 && k.length === 2 && c[k[0]] === 2) return { sp: 4 }; return { sp: 0 };
}
module.exports = { loadEngine };
