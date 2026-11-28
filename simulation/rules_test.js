// Regeltests direkt gegen den echten Spielcode
const { loadEngine } = require('./engine');
const HTML = process.argv[2] || require('path').join(__dirname, '..', 'public', 'index.html');
let pass = 0, fail = 0;
function check(name, cond, info) {
    if (cond) { pass++; console.log('  ✓ ' + name); }
    else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info) : '')); }
}
function fresh(c1, c2, opts = {}) {
    const E = loadEngine(HTML);
    const g = E.game;
    E.w.__keepScrolls = true;
    g.vsAI = !!opts.ai; if (opts.ai) g.aiDifficulty = opts.ai;
    g.player1.character = c1; g.player1.gender = 0; g.player1.isAI = false; g.player1.name = 'A';
    g.player2.character = c2; g.player2.gender = 0; g.player2.isAI = !!opts.ai; g.player2.name = 'B';
    g.startBattle(); E.runTimers();
    // Spieler*in 1 beginnt immer
    if (g.currentPlayerIndex !== 0) { g.currentPlayerIndex = 0; g.player1.health = 100; g.player2.health = 108; g.initDice(); }
    E.w.__scrolls.length = 0;
    return { E, g };
}
function unlock(p, n) { for (let i = 0; i < n; i++) p.abilityUnlocked[i] = true; p.currentAbilityIndex = n; }
function setDice(g, vals) { g.currentDice = vals.slice(); g.diceKept = vals.map(() => false); g.diceLocked = vals.map(() => false); g.rollsRemaining = 0; }

console.log('Würfel-Diebstahl (Rebell)');
{
    const { E, g } = fresh(0, 1); unlock(g.player2, 1);
    setDice(g, [6, 6, 6, 6, 6, 6]); g.selectAction('attack'); for (let i = 0; i < 6; i++) g.toggleDiceKeep(i);
    g.executeAction(); E.runTimers();
    check('alle Würfel genutzt → kein Bonuswürfel', g.player2.bonusDice === 0 && g.currentDice.length === 6, { bonus: g.player2.bonusDice, dice: g.currentDice.length });
}
{
    const { E, g } = fresh(0, 1); unlock(g.player2, 1);
    setDice(g, [6, 6, 2, 3, 4, 5]); g.selectAction('attack'); g.toggleDiceKeep(0); g.toggleDiceKeep(1);
    g.executeAction(); E.runTimers();
    check('unbenutzte Würfel → Rebell würfelt mit 7', g.currentDice.length === 7, g.currentDice.length);
}
console.log('Kriegsmeister / Doppelwertung (Soldat)');
{
    const { E, g } = fresh(0, 2); unlock(g.player1, 2);
    setDice(g, [6, 6, 5, 5, 1, 2]); g.actionSelected = 'attack'; [0, 1, 2, 3].forEach(i => g.diceKept[i] = true);
    const hp = g.player2.health; g.executeAttackLogic(); E.runTimers();
    check('Kriegsmeister: zwei Werte werden abgelehnt', g.player2.health === hp && g.turnCount === 0, { hp: g.player2.health, turn: g.turnCount });
}
{
    const { E, g } = fresh(0, 2); unlock(g.player1, 4);
    setDice(g, [6, 6, 5, 5, 1, 2]); g.actionSelected = 'attack'; [0, 1, 2, 3].forEach(i => g.diceKept[i] = true);
    const hp = g.player2.health; g.executeAttackLogic(); E.runTimers();
    check('Doppelwertung: 6+6+5+5 +3 +2 = 27 Schaden', hp - g.player2.health === 27, hp - g.player2.health);
}
console.log('Ressourcen-Raub (Taschendieb)');
{
    const { E, g } = fresh(2, 0); unlock(g.player1, 3);
    g.player2.abilityUnlocked = [true, false, false, false]; g.player2.currentAbilityIndex = 1; g.player2.abilityProgress = [7, 3, 0, 0]; g.player2.fp = 10;
    setDice(g, [4, 4, 4, 1, 2, 6]); g.selectAction('ability'); [0, 1, 2].forEach(i => g.toggleDiceKeep(i));
    g.executeAction(); E.runTimers();
    check('Fortschritt der offenen Fähigkeit 3 → 2, freigeschaltete bleibt', g.player2.abilityProgress[1] === 2 && g.player2.abilityUnlocked[0] && g.player2.abilityProgress[0] === 7, g.player2.abilityProgress);
}
{
    const { E, g } = fresh(2, 0); unlock(g.player1, 3);
    g.player2.abilityUnlocked = [true, false, false, false]; g.player2.currentAbilityIndex = 1; g.player2.abilityProgress = [7, 0, 0, 0]; g.player2.fp = 7;
    setDice(g, [4, 4, 4, 1, 2, 6]); g.selectAction('ability'); [0, 1, 2].forEach(i => g.toggleDiceKeep(i));
    g.executeAction(); E.runTimers();
    check('kein offener Fortschritt → nichts gestohlen, Anzeige bleibt 7/7', g.player2.abilityProgress[0] === 7 && g.player2.fp === 7, { p: g.player2.abilityProgress, fp: g.player2.fp });
}
console.log('Neue Balance-Werte');
{
    const { E, g } = fresh(1, 0); unlock(g.player1, 2);
    setDice(g, [2, 3, 4, 5, 6, 6]); g.selectAction('heal');
    const hp = g.player2.health; g.executeAction(); E.runTimers();
    check('Kriegsstrateg*in: 3 Schaden am Zugende', hp - g.player2.health === 3, hp - g.player2.health);
}
{
    const { E, g } = fresh(2, 0);
    // Start: Fortschritt [5,0,0,0]; 3er-Pasch gibt 2 FP → Fähigkeit 1 frei; nächster 3er-Pasch (2 FP) noch nicht, 4er-Pasch (3) schon
    g.player1.addAbilityPoints(2);
    g.player1.addAbilityPoints(3);
    check('Taschendieb*in: Fähigkeit 2 kostet 3 FP', g.player1.abilityUnlocked[1] === true && g.player1.currentAbilityIndex === 2, g.player1.abilityProgress);
    const s = loadEngine(HTML); const p = s.game.player1; p.character = 0; p.reset(); p.addAbilityPoints(2); p.addAbilityPoints(3);
    check('andere Charaktere: Fähigkeit 2 kostet weiter 7 FP', p.abilityUnlocked[1] === false, p.abilityProgress);
}
console.log('Vorschau = tatsächliche Wertung');
{
    const { E, g } = fresh(0, 0);
    const cases = [[6, 6, 6, 6, 6, 6], [1, 2, 3, 4, 5, 6], [2, 3, 4, 5, 6, 6], [3, 3, 3, 3, 1, 2], [5, 5, 5, 1, 2, 4], [2, 2, 4, 4]];
    let ok = true, info = [];
    for (const c of cases) {
        setDice(g, c); g.actionSelected = 'ability'; c.forEach((v, i) => g.diceKept[i] = true);
        const prev = g.calculateAbilityPoints();
        const sp0 = g.player1.sp; g.collectAbilityPoints(); E.runTimers();
        // collect beendet den Zug → zurückstellen
        const got = g.player1.sp - sp0; g.currentPlayerIndex = 0; g.state = 'Playing';
        info.push(c.join('') + ':' + prev.sp + '/' + got); if (prev.sp !== got) ok = false;
    }
    check('Vorschau-SP stimmen mit gesammelten SP überein (6er 18, Gr. Str. 10, Kl. Str. 6, 4er 5, 3er 3, 2×2 4)', ok, info);
}
console.log('KI nutzt dieselben Regeln');
{
    const { E, g } = fresh(0, 2, { ai: 'Mittel' });
    g.currentPlayerIndex = 1; unlock(g.player2, 1);
    setDice(g, [4, 4, 4, 1, 2, 6]); const fp0 = g.player2.fp, sp0 = g.player2.sp;
    g._aiExecute('ability'); E.runTimers();
    check('KI-Taschendieb*in: 3er-Pasch = +2 FP, +4 SP (wie Mensch, kein FP-Extra)', g.player2.fp - fp0 === 2 && g.player2.sp - sp0 === 4, { fp: g.player2.fp - fp0, sp: g.player2.sp - sp0 });
}
{
    const { E, g } = fresh(0, 1, { ai: 'Schwer' });
    g.currentPlayerIndex = 1; unlock(g.player2, 3); g.player2.health = 70; g.player2.lastDamageReceived = 20;
    setDice(g, [6, 6, 5, 3, 2, 1]);
    g._aiExecute('block'); E.runTimers();
    check('KI-Block: nur gleiche Werte zählen (6+6=12 < 20 → kein Heilen)', g.player2.health === 70, g.player2.health);
}
{
    const { E, g } = fresh(0, 3, { ai: 'Mittel' });
    g.currentPlayerIndex = 1; unlock(g.player2, 2);
    setDice(g, [1, 1, 1, 2, 3, 4]); const sp0 = g.player2.sp;
    g._aiExecute('heal'); E.runTimers();
    check('KI-Quacksalber*in: Heilung gibt +3 SP (vorher +2)', g.player2.sp - sp0 === 3, g.player2.sp - sp0);
}
console.log('Würfel-Zerstörer');
{
    const { E, g } = fresh(1, 2); unlock(g.player2, 4);
    g.player1.consecutiveAttacks = 8; // Erschöpfung → nur 1 Würfel
    g.currentPlayerIndex = 1; g.actionSelected = null; g.endTurn(); E.runTimers();
    check('letzter Würfel wird nicht zerstört', g.currentDice.length === 1 && g.currentDice[0] !== -1, g.currentDice);
}
console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail ? 1 : 0);
