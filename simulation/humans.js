// Menschenähnliche Spieler*innen für den echten Spielcode.
// Sie bedienen das Spiel nur über dieselben Funktionen wie die Knöpfe
// (rollDice, selectAction, toggleDiceKeep, rerollDie, useRestart, executeAction).
//
// Wie ein Mensch:
//  - entscheidet sich nach dem 1. Wurf für eine Aktion (danach nicht mehr änderbar, wie im Spiel)
//  - schätzt grob ab, was die restlichen Würfe noch bringen (Erfahrene besser als Anfänger*innen)
//  - hat einen eigenen Spielstil (mal angriffslustig, mal vorsichtig, mal Sammler*in)
//  - macht Fehler: wählt manchmal nicht die beste Aktion, vergisst Fähigkeiten, hört zu früh auf
const LEVELS = {
    Anfaenger:   { skill: 0.35, foresight: 0.3, rememberAbilities: 0.5, impatience: 0.15 },
    Gelegenheit: { skill: 0.65, foresight: 0.7, rememberAbilities: 0.8, impatience: 0.05 },
    Erfahren:    { skill: 0.90, foresight: 1.0, rememberAbilities: 0.97, impatience: 0.0 }
};

function makeHuman(levelName, rnd = Math.random) {
    const L = LEVELS[levelName];
    const u = (a, b) => a + (b - a) * rnd();
    return { level: levelName, ...L, aggression: u(0.7, 1.3), caution: u(0.7, 1.3), collector: u(0.7, 1.3), rnd };
}

function playHumanTurn(E, me) {
    const g = E.game, CT = E.CharacterType, run = E.runTimers;
    const startTurn = g.turnCount;
    const cur = g.getCurrentPlayer(), opp = g.getOpponent();
    const has = (ch, i) => g.playerHasEffect(cur, ch, i);
    const hasZweier = has(CT.Taschendieb, 1), hasHealMgr = has(CT.Quacksalber, 1);
    const hasFuenfer = has(CT.Rebell, 3), hasDoppel = has(CT.Soldat, 3);
    const bonusDmg = (has(CT.Soldat, 0) ? 3 : 0) + (has(CT.Soldat, 1) ? 2 : 0);
    const turnOver = () => g.turnCount !== startTurn || g.state !== 'Playing';
    const R = me.rnd;

    const dice = () => g.currentDice;
    const free = () => dice().map((v, i) => i).filter(i => dice()[i] > 0 && !g.diceKept[i]);
    const eff = (v) => (hasFuenfer && v === 5) ? 6 : v;
    function groups(skipOnes) {
        const m = {};
        dice().forEach((v, i) => { if (v > 0 && !(skipOnes && v === 1)) { const e = eff(v); (m[e] = m[e] || { value: e, idx: [] }).idx.push(i); } });
        return Object.values(m).map(x => ({ ...x, count: x.idx.length }));
    }
    const pRoll = (r, faces) => 1 - Math.pow(1 - faces / 6, r);   // Chance, dass ein Würfel in r Würfen trifft

    // ---- Bewertung einer möglichen Aktion (grobe menschliche Schätzung) ----
    function evaluate() {
        const r = g.rollsRemaining, alive = dice().filter(v => v > 0).length;
        const fs = me.foresight;
        // Angriff: beste Gruppe plus erwarteter Zuwachs
        let atkBest = 0, atkNow = 0;
        for (const gr of groups(hasHealMgr)) {
            const faces = (hasFuenfer && gr.value === 6) ? 2 : 1;
            const pot = gr.value * (gr.count + fs * (alive - gr.count) * pRoll(r, faces) * 0.8);
            atkBest = Math.max(atkBest, pot); atkNow = Math.max(atkNow, gr.value * gr.count);
        }
        if (atkNow > 0) atkNow += bonusDmg;
        atkBest = atkBest > 0 ? atkBest + bonusDmg : 0;
        const kill = atkNow >= opp.health;
        const exhaustPenalty = me.skill * (cur.consecutiveAttacks >= 2 ? 6 * (cur.consecutiveAttacks - 1) : 0);
        let attackU = kill ? 999 : atkBest * me.aggression - exhaustPenalty;
        if (opp.health <= atkBest * 1.2) attackU *= 1.3;

        // Heilen
        const healFaces = hasZweier ? 2 : 1;
        const onesNow = dice().filter(v => v === 1 || (hasZweier && v === 2)).length;
        const onesPot = onesNow + fs * (alive - onesNow) * pRoll(r, healFaces);
        const missing = Math.max(0, 100 - cur.health);
        const urgency = cur.health < 40 ? 1.6 : cur.health < 70 ? 1.0 : 0.4;
        let healU = Math.min(onesPot * 5, missing) * me.caution * urgency;
        if (cur.consecutiveAttacks >= 2) healU += 4 * me.skill;
        if (has(CT.Quacksalber, 1)) healU += 3 * 1.8;

        // Sammeln (FP/SP)
        const counts = {};
        dice().forEach(v => { if (v > 0) counts[v] = (counts[v] || 0) + 1; });
        const maxC = Math.max(0, ...Object.values(counts));
        const expC = maxC + fs * (alive - maxC) * pRoll(r, 1);
        let combo = expC >= 5.6 ? { fp: 6, sp: 18 } : expC >= 4 ? { fp: 3, sp: 5 } : expC >= 3 ? { fp: 2, sp: 3 } : expC >= 2.5 ? { fp: 1, sp: 2 } : { fp: 0, sp: 0 };
        const uniq = Object.keys(counts).map(Number).sort((a, b) => a - b);
        let run1 = 1, bestRun = 1;
        for (let i = 1; i < uniq.length; i++) { run1 = uniq[i] === uniq[i - 1] + 1 ? run1 + 1 : 1; bestRun = Math.max(bestRun, run1); }
        if (bestRun >= 5) combo = { fp: 3, sp: 6 };
        else if (bestRun === 4 && r > 0 && fs > 0.5 && combo.sp < 6) combo = { fp: 3 * 0.55, sp: 6 * 0.55 };
        const spWeight = 1.8 * (1 + Math.max(0, cur.sp - 25) / 30);
        const fpWeight = cur.currentAbilityIndex < 4 ? 2.5 : 0.2;
        let abilityU = (combo.sp * spWeight + combo.fp * fpWeight) * me.collector;
        if (cur.sp + combo.sp >= 55) abilityU = 998;
        if (cur.consecutiveAttacks >= 2) abilityU += 4 * me.skill;

        // Blocken (Rebell)
        let blockU = -1;
        if (has(CT.Rebell, 2) && cur.lastDamageReceived > 0 && R() < me.rememberAbilities) {
            let bestSum = 0;
            for (const gr of groups(false)) bestSum = Math.max(bestSum, gr.value * (gr.count + fs * (alive - gr.count) * pRoll(r, 1)));
            const p = bestSum >= cur.lastDamageReceived ? 0.85 : bestSum >= cur.lastDamageReceived * 0.7 ? 0.4 : 0.1;
            blockU = p * Math.min(cur.lastDamageReceived, missing) * me.caution * 1.1 + (cur.consecutiveAttacks >= 2 ? 4 * me.skill : 0);
        }
        return { attack: attackU, heal: healU, ability: abilityU, block: blockU };
    }

    function choose(u) {
        const opts = Object.keys(u).filter(k => u[k] >= 0);
        opts.sort((a, b) => u[b] - u[a]);
        if (u[opts[0]] >= 998 || R() < me.skill) return opts[0];
        // Fehler / Bauchentscheidung: zufällig, aber eher gute Optionen
        const w = opts.map(k => Math.max(0.5, u[k]));
        let t = R() * w.reduce((a, b) => a + b, 0);
        for (let i = 0; i < opts.length; i++) { t -= w[i]; if (t <= 0) return opts[i]; }
        return opts[0];
    }

    // ---- Würfel markieren passend zur Aktion ----
    let target = null;   // gewählter Wert bei Angriff/Block
    function markFor(action) {
        const d = dice();
        if (action === 'heal') {
            d.forEach((v, i) => { if (!g.diceKept[i] && (v === 1 || (hasZweier && v === 2))) g.toggleDiceKeep(i); });
            return;
        }
        if (action === 'attack' || action === 'block') {
            const forAtk = action === 'attack';
            const gs = forAtk ? groups(hasHealMgr) : groups(false).map(x => x); // Block: Rohwerte
            const lockedVals = [...new Set(d.map((v, i) => (g.diceKept[i] && v > 0 && !(forAtk && hasHealMgr && v === 1)) ? (forAtk ? eff(v) : v) : null).filter(x => x !== null))];
            let chosen = [];
            if (lockedVals.length) chosen = lockedVals;
            else if (gs.length) {
                const r = g.rollsRemaining, alive = d.filter(v => v > 0).length;
                gs.sort((a, b) => (b.value * (b.count + me.foresight * (alive - b.count) * pRoll(r, 1))) - (a.value * (a.count + me.foresight * (alive - a.count) * pRoll(r, 1))));
                chosen = [gs[0].value];
                if (hasDoppel && gs[1] && (r === 0 || gs[1].count >= 2)) chosen.push(gs[1].value);
            }
            if (hasDoppel && chosen.length === 1 && g.rollsRemaining === 0) {
                const extra = gs.filter(x => x.value !== chosen[0]).sort((a, b) => b.value * b.count - a.value * a.count)[0];
                if (extra) chosen.push(extra.value);
            }
            target = chosen;
            d.forEach((v, i) => {
                if (g.diceKept[i] || v <= 0) return;
                const ev = forAtk ? eff(v) : v;
                if (chosen.includes(ev)) g.toggleDiceKeep(i);
                else if (forAtk && hasHealMgr && v === 1) g.toggleDiceKeep(i);
            });
            return;
        }
        if (action === 'ability') {
            if (g.rollsRemaining > 0) {
                // Zwischenstand: Pasch oder Straße festhalten
                const counts = {};
                d.forEach(v => { if (v > 0) counts[v] = (counts[v] || 0) + 1; });
                const uniq = Object.keys(counts).map(Number).sort((a, b) => a - b);
                let bestRun = [], runv = [];
                for (const v of uniq) { runv = (runv.length && v === runv[runv.length - 1] + 1) ? runv.concat(v) : [v]; if (runv.length > bestRun.length) bestRun = runv; }
                const maxEntry = Object.entries(counts).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
                const keepVals = (bestRun.length >= 4 && (!maxEntry || maxEntry[1] < 3)) ? bestRun : (maxEntry ? [Number(maxEntry[0])] : []);
                const used = new Set();
                d.forEach((v, i) => {
                    if (g.diceKept[i] || v <= 0 || !keepVals.includes(v)) return;
                    if (keepVals.length > 1) { if (used.has(v)) return; used.add(v); }
                    g.toggleDiceKeep(i);
                });
            } else {
                // Endwertung: beste Auswahl treffen (alles, Pasch-Gruppe oder genau zwei Paare)
                const alive = d.map((v, i) => i).filter(i => d[i] > 0);
                const lockedIdx = alive.filter(i => g.diceLocked[i]);
                const cands = [alive];
                const byVal = {};
                alive.forEach(i => (byVal[d[i]] = byVal[d[i]] || []).push(i));
                const pairs = Object.values(byVal).filter(a => a.length >= 2).sort((a, b) => b.length - a.length);
                if (pairs.length >= 2) cands.push(pairs[0].slice(0, 2).concat(pairs[1].slice(0, 2)));
                let best = null, bestS = -1;
                for (const c of cands) {
                    if (!lockedIdx.every(i => c.includes(i))) continue;
                    const s = E.scoreCombo(c.map(i => d[i])).sp;
                    if (s > bestS) { bestS = s; best = c; }
                }
                // Anfänger*innen markieren oft einfach alles
                if (!best || R() > me.skill) best = alive;
                alive.forEach(i => { if (!g.diceKept[i] && best.includes(i)) g.toggleDiceKeep(i); else if (g.diceKept[i] && !g.diceLocked[i] && !best.includes(i)) g.toggleDiceKeep(i); });
            }
        }
    }

    // ================= Ablauf eines Zuges =================
    g.rollDice(); run();
    if (turnOver()) return;

    // Selber-Neustart (Quacksalber 4): bei schwachem 1. Wurf
    if (has(CT.Quacksalber, 3) && !g.restartUsed && R() < me.rememberAbilities) {
        const u0 = evaluate();
        if (Math.max(u0.attack, u0.ability, u0.heal) < 12) { g.useRestart(); run(); }
    }

    const action = choose(evaluate());
    const st = playHumanTurn.stats = playHumanTurn.stats || {};
    const key = cur.character + ':' + me.level;
    st[key] = st[key] || { attack: 0, heal: 0, ability: 0, block: 0 };
    st[key][action]++;
    g.selectAction(action); run();
    if (turnOver()) return;

    while (true) {
        markFor(action);
        if (g.rollsRemaining <= 0 || free().length === 0) break;
        if (R() < me.impatience) break;          // keine Lust mehr zu würfeln
        g.rollDice(); run();
        if (turnOver()) return;
    }

    // Neuwurf-Bonus (Quacksalber 1): einen unmarkierten Würfel neu werfen (+1 SP)
    if (has(CT.Quacksalber, 0) && !g.rerollUsed && R() < me.rememberAbilities) {
        const f = free();
        if (f.length) { g.rerollDie(f[0]); run(); markFor(action); }
        else {
            // alle markiert: unwichtigsten Würfel nehmen geht nicht ohne Risiko → nur Erfahrene lassen es
        }
    }
    if (g.rollsRemaining === 0) markFor(action);

    // Nichts markierbar? Angriff/Block brauchen mindestens 1 Würfel, Sammeln alle
    if (g.getMarkedDice().length === 0 && action !== 'heal') {
        const d = dice();
        if (action === 'ability') d.forEach((v, i) => { if (v > 0) g.toggleDiceKeep(i); });
        else {
            let bi = -1; d.forEach((v, i) => { if (v > 0 && !(hasHealMgr && v === 1 && action === 'attack') && (bi < 0 || eff(v) > eff(d[bi]))) bi = i; });
            if (bi >= 0) g.toggleDiceKeep(bi);
        }
    }
    g.executeAction(); run();
    if (!turnOver()) {
        // Sollte nicht passieren: Aktion abgelehnt → zählen und Zug beenden
        playHumanTurn.stuck = (playHumanTurn.stuck || 0) + 1;
        g.actionSelected = null; g.endTurn(); run();
    }
}

module.exports = { LEVELS, makeHuman, playHumanTurn };
