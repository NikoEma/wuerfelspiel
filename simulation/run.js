// Balance-Simulation mit dem echten Spielcode und menschenähnlichen Spieler*innen.
// Aufruf: node run.js [index.html] [Spiele pro Paarung und Stufe] [Ausgabe.json]
// Standard: ../public/index.html, 250 Spiele (≈ 25.000 Partien, unter 1 Minute)
const { fork } = require('child_process');
const os = require('os');
const path = require('path');
const fs = require('fs');

const CHARS = ['Soldat', 'Rebell', 'Taschendieb', 'Quacksalber'];
const LEVELS = ['Anfaenger', 'Gelegenheit', 'Erfahren'];

if (process.argv[2] === '--worker') {
    const { loadEngine } = require('./engine');
    const { makeHuman, playHumanTurn } = require('./humans');
    const E = loadEngine(process.argv[3]);
    const g = E.game;
    process.on('message', (jobs) => {
        const out = [];
        for (const job of jobs) {
            for (let n = 0; n < job.games; n++) out.push(playGame(job));
        }
        process.send({ results: out, errors: (E.w.__errors || []).slice(0, 5), stuck: playHumanTurn.stuck || 0, stats: playHumanTurn.stats || {} });
    });
    function playGame(job) {
        const vsAI = !!job.ai;
        g.trainingMode = false; g.onlineMode = false;
        g.vsAI = vsAI; if (vsAI) g.aiDifficulty = job.ai;
        g.player1.character = job.c1; g.player1.gender = 0; g.player1.isAI = false; g.player1.name = 'A';
        g.player2.character = job.c2; g.player2.gender = 1; g.player2.isAI = vsAI; g.player2.name = 'B';
        const h1 = makeHuman(job.l1), h2 = vsAI ? null : makeHuman(job.l2);
        const usage = [{}, {}];
        g.startBattle(); E.runTimers();
        const starter = g.currentPlayerIndex;
        let guard = 0;
        while (g.state === 'Playing' && guard++ < 400) {
            const p = g.getCurrentPlayer();
            if (p.isAI) { const t = g.turnCount; E.runTimers(); if (g.turnCount === t && g.state === 'Playing') { g.endTurn(); E.runTimers(); } continue; }
            playHumanTurn(E, g.currentPlayerIndex === 0 ? h1 : h2);
        }
        const p1 = g.player1, p2 = g.player2;
        let winner = -1, how = 'timeout';
        if (g.state === 'GameOver') {
            if (p1.health <= 0 && p2.health > 0) { winner = 1; how = 'elim'; }
            else if (p2.health <= 0 && p1.health > 0) { winner = 0; how = 'elim'; }
            else if (p1.sp >= 55 && p2.sp < 55) { winner = 0; how = 'sp'; }
            else if (p2.sp >= 55 && p1.sp < 55) { winner = 1; how = 'sp'; }
            else { // beide Bedingungen gleichzeitig: Spiel entscheidet nach Zugreihenfolge – aus Meldung nicht lesbar
                winner = (p1.health <= 0) ? 1 : 0; how = p1.health <= 0 || p2.health <= 0 ? 'elim' : 'sp';
            }
        }
        return { c1: job.c1, c2: job.c2, l1: job.l1, l2: job.l2, ai: job.ai || null, starter, winner, how, turns: g.turnCount,
                 ab1: p1.abilityUnlocked.filter(Boolean).length, ab2: p2.abilityUnlocked.filter(Boolean).length };
    }
    return;
}

// ================= Hauptprozess =================
const html = process.argv[2] || path.join(__dirname, '..', 'public', 'index.html');
const N = +process.argv[3] || 250;
const outFile = process.argv[4];
const jobs = [];
for (const l of LEVELS) for (let c1 = 0; c1 < 4; c1++) for (let c2 = 0; c2 < 4; c2++) jobs.push({ c1, c2, l1: l, l2: l, games: N });
// Gemischte Stufen: wie stark zählt Können gegenüber Glück?
for (let c1 = 0; c1 < 4; c1++) for (let c2 = 0; c2 < 4; c2++) {
    jobs.push({ c1, c2, l1: 'Erfahren', l2: 'Anfaenger', games: Math.ceil(N / 2) });
    jobs.push({ c1, c2, l1: 'Gelegenheit', l2: 'Anfaenger', games: Math.ceil(N / 2) });
}
// Gegen die Spiel-KI
for (const ai of ['Leicht', 'Mittel', 'Schwer']) for (const l of LEVELS) for (let c1 = 0; c1 < 4; c1++) for (let c2 = 0; c2 < 4; c2++)
    jobs.push({ c1, c2, l1: l, ai, games: Math.ceil(N / 4) });

const W = Math.max(1, os.cpus().length);
const parts = Array.from({ length: W }, () => []);
jobs.forEach((j, i) => parts[i % W].push(j));
const t0 = Date.now();
let results = [], done = 0, errors = [], stuck = 0, astats = {};
parts.forEach((p) => {
    const ch = fork(__filename, ['--worker', path.resolve(html)]);
    ch.send(p);
    ch.on('message', (m) => {
        results = results.concat(m.results); for (const k in m.stats) { astats[k] = astats[k] || {attack:0,heal:0,ability:0,block:0}; for (const a in m.stats[k]) astats[k][a] += m.stats[k][a]; } errors = errors.concat(m.errors); stuck += m.stuck; ch.kill();
        if (++done === W) report();
    });
});

function pct(a, b) { return b ? (100 * a / b).toFixed(1) + '%' : '-'; }
function report() {
    const secs = ((Date.now() - t0) / 1000).toFixed(0);
    const hh = results.filter(r => !r.ai);
    const L = [];
    const log = (s = '') => L.push(s);
    log(`Simulierte Partien: ${results.length} (echter Spielcode, ${secs} s)`);
    log(`Abgelehnte Aktionen: ${stuck}, JS-Fehler: ${errors.length}${errors.length ? ' → ' + errors[0].split('\n')[0] : ''}`);
    log(`Unentschieden/Abbruch (>400 Züge): ${pct(results.filter(r => r.winner < 0).length, results.length)}`);

    for (const lvl of LEVELS) {
        const set = hh.filter(r => r.l1 === lvl && r.l2 === lvl && r.winner >= 0);
        log(`\n=== Mensch gegen Mensch, beide ${lvl} (${set.length} Partien) ===`);
        const w = [0, 0, 0, 0], gm = [0, 0, 0, 0];
        set.forEach(r => { gm[r.c1]++; gm[r.c2]++; w[r.winner === 0 ? r.c1 : r.c2]++; });
        log('Siegquote: ' + CHARS.map((c, i) => `${c} ${pct(w[i], gm[i])}`).join(' | '));
        log('Matchups (Zeile gewinnt gegen Spalte):');
        log('              ' + CHARS.map(c => c.slice(0, 7).padStart(8)).join(''));
        for (let a = 0; a < 4; a++) {
            let row = CHARS[a].padEnd(14);
            for (let b = 0; b < 4; b++) {
                let wins = 0, games = 0;
                set.forEach(r => {
                    if (r.c1 === a && r.c2 === b) { games++; if (r.winner === 0) wins++; }
                    if (r.c2 === a && r.c1 === b) { games++; if (r.winner === 1) wins++; }
                });
                row += (a === b ? '   —   ' : pct(wins, games)).padStart(8);
            }
            log(row);
        }
        const st = set.filter(r => r.winner === r.starter).length;
        log(`Startspieler*in gewinnt: ${pct(st, set.length)}`);
        log(`Siegart: Elimination ${pct(set.filter(r => r.how === 'elim').length, set.length)}, Transzendenz ${pct(set.filter(r => r.how === 'sp').length, set.length)}`);
        const turns = set.map(r => r.turns).sort((a, b) => a - b);
        log(`Züge: Median ${turns[Math.floor(turns.length / 2)]}, 90 % unter ${turns[Math.floor(turns.length * 0.9)]}, Maximum ${turns[turns.length - 1]}`);
        const ab = [0, 0, 0, 0], ab4 = [0, 0, 0, 0], abn = [0, 0, 0, 0];
        set.forEach(r => { ab[r.c1] += r.ab1; ab[r.c2] += r.ab2; abn[r.c1]++; abn[r.c2]++; if (r.ab1 === 4) ab4[r.c1]++; if (r.ab2 === 4) ab4[r.c2]++; });
        log('Fähigkeiten im Schnitt (alle 4): ' + CHARS.map((c, i) => `${c} ${(ab[i] / abn[i]).toFixed(1)} (${pct(ab4[i], abn[i])})`).join(' | '));
    }

    log('\n=== Können gegen Glück (gemischte Stufen) ===');
    for (const [a, b] of [['Erfahren', 'Anfaenger'], ['Gelegenheit', 'Anfaenger']]) {
        const set = hh.filter(r => r.l1 === a && r.l2 === b && r.winner >= 0);
        log(`${a} gewinnt gegen ${b}: ${pct(set.filter(r => r.winner === 0).length, set.length)} (${set.length} Partien)`);
    }

    log('\n=== Mensch gegen Spiel-KI (Siegquote des Menschen) ===');
    log('              ' + LEVELS.map(l => l.padStart(13)).join(''));
    for (const ai of ['Leicht', 'Mittel', 'Schwer']) {
        let row = ('KI ' + ai).padEnd(14);
        for (const l of LEVELS) {
            const set = results.filter(r => r.ai === ai && r.l1 === l && r.winner >= 0);
            row += pct(set.filter(r => r.winner === 0).length, set.length).padStart(13);
        }
        log(row);
    }
    const aiSet = results.filter(r => r.ai && r.winner >= 0);
    log('KI-Siegquote nach KI-Charakter: ' + CHARS.map((c, i) => { const s = aiSet.filter(r => r.c2 === i); return `${c} ${pct(s.filter(r => r.winner === 1).length, s.length)}`; }).join(' | '));

    log('\n=== Gewählte Aktionen der Menschen (Erfahren) ===');
    for (let c = 0; c < 4; c++) { const a = astats[c + ':Erfahren']; if (!a) continue; const t = a.attack + a.heal + a.ability + a.block;
        log(CHARS[c].padEnd(13) + ['attack','heal','ability','block'].map(k => `${k} ${pct(a[k], t)}`).join(' | ')); }
    const text = L.join('\n');
    console.log(text);
    if (outFile) fs.writeFileSync(outFile, JSON.stringify({ text, results }, null, 0));
}
