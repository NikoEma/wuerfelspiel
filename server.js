const express = require('express');
const path = require('path');
const { createServer } = require('http');
const { Server } = require('socket.io');

// Wie lange ein*e Spieler*in weg sein darf (Handy gesperrt, WLAN-Wechsel, Tab im Hintergrund),
// bevor die Partie abgebrochen wird.
const RECONNECT_GRACE_MS = 2 * 60 * 1000;

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
    // Spielnachrichten sind winzig – große Pakete sind nie legitim
    maxHttpBufferSize: 32 * 1024,
    // Kurze Verbindungsabbrüche überstehen: Socket.IO stellt Socket-ID, Räume,
    // socket.data und verpasste Nachrichten automatisch wieder her.
    connectionStateRecovery: {
        maxDisconnectionDuration: RECONNECT_GRACE_MS,
        skipMiddlewares: true
    }
});

app.use(express.static(path.join(__dirname, 'public'), {
    etag: false,
    maxAge: 0
}));

// ===== ONLINE MULTIPLAYER =====
// rooms[code] = { players: [socketId1, socketId2], graceTimers: { socketId: Timeout } }
const rooms = {};

// ===== TV-ANZEIGE =====
// Der Fernseher öffnet die Seite mit ?tv und bekommt einen 4-stelligen Code.
// Das Handy koppelt sich mit dem Code und schickt bei jeder Änderung den Spielstand.
// tvRooms[code] = { tv: socketId, graceTimer }
const tvRooms = {};
// Meldet dem Fernseher „Handy getrennt“ nur, wenn kein Handy mehr gekoppelt ist
function notifyIfNoPhoneLeft(code) {
    const members = io.sockets.adapter.rooms.get('tv:' + code);
    const tvr = tvRooms[code];
    let phones = 0;
    if (members) members.forEach((id) => { if (!tvr || id !== tvr.tv) phones++; });
    if (phones === 0) io.to('tv:' + code).emit('tvPhoneLeft');
}

function generateTvCode() {
    let code;
    do { code = String(Math.floor(1000 + Math.random() * 9000)); } while (tvRooms[code]);
    return code;
}

// Obergrenze für Würfel pro Wurf (6 Basis + Bonuswürfel, großzügig bemessen)
const MAX_DICE = 20;

// Nur diese Aktionstypen werden an die Mitspieler*innen weitergeleitet
const ALLOWED_ACTIONS = new Set([
    'selectCharacter', 'selectGender', 'rollDice', 'toggleDiceKeep',
    'selectAction', 'executeAction', 'rerollDie', 'useRestart',
    'surrender', 'endTurn'
]);

function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
}

function rollDiceValues(count) {
    const values = [];
    for (let i = 0; i < count; i++) values.push(Math.floor(Math.random() * 6) + 1);
    return values;
}

// Callback nur aufrufen, wenn der Client wirklich eine Funktion mitgeschickt hat.
// Ohne diese Prüfung bringt eine einzige fehlerhafte Nachricht den ganzen Server zum Absturz.
function reply(callback, data) {
    if (typeof callback === 'function') callback(data);
}

function isValidDiceCount(n) {
    return Number.isInteger(n) && n >= 1 && n <= MAX_DICE;
}

function closeRoom(code, notifyFromSocket) {
    const room = rooms[code];
    if (!room) return;
    Object.values(room.graceTimers).forEach(clearTimeout);
    if (notifyFromSocket) notifyFromSocket.to(code).emit('playerDisconnected');
    else io.to(code).emit('playerDisconnected');
    room.players.forEach((id) => {
        const s = io.sockets.sockets.get(id);
        if (s) {
            s.leave(code);
            s.data.roomCode = null;
            s.data.playerNumber = null;
        }
    });
    delete rooms[code];
    console.log('Room closed:', code);
}

io.on('connection', (socket) => {
    // --- Wiederverbindung nach kurzem Abbruch ---
    if (socket.recovered) {
        const code = socket.data.roomCode;
        const room = code && rooms[code];
        if (room && room.graceTimers[socket.id]) {
            clearTimeout(room.graceTimers[socket.id]);
            delete room.graceTimers[socket.id];
            socket.to(code).emit('playerReconnected');
            console.log('Client recovered:', socket.id, 'room', code);
        } else if (code && !room) {
            // Raum ist inzwischen geschlossen worden
            socket.data.roomCode = null;
            socket.emit('playerDisconnected');
        }
    } else {
        console.log('Client connected:', socket.id);
    }
    // TV-Kopplung nach kurzem Abbruch wiederherstellen
    if (socket.recovered && socket.data.tvCode) {
        const tvr = tvRooms[socket.data.tvCode];
        if (tvr && socket.data.tvRole === 'tv' && tvr.graceTimer) { clearTimeout(tvr.graceTimer); tvr.graceTimer = null; }
        if (tvr && socket.data.tvRole === 'phone') socket.to('tv:' + socket.data.tvCode).emit('tvPaired');
    }

    socket.on('tvCreate', (callback) => {
        if (socket.data.tvCode && tvRooms[socket.data.tvCode] && socket.data.tvRole === 'tv') {
            return reply(callback, { code: socket.data.tvCode });
        }
        const code = generateTvCode();
        tvRooms[code] = { tv: socket.id, graceTimer: null };
        socket.join('tv:' + code);
        socket.data.tvCode = code;
        socket.data.tvRole = 'tv';
        reply(callback, { code: code });
        console.log('TV created:', code);
    });

    socket.on('tvJoin', (code, callback) => {
        if (typeof code !== 'string' || !/^\d{4}$/.test(code.trim())) return reply(callback, { error: 'Bitte den 4-stelligen Code vom Fernseher eingeben.' });
        code = code.trim();
        if (!tvRooms[code]) return reply(callback, { error: 'Kein Fernseher mit diesem Code gefunden.' });
        if (socket.data.tvCode && socket.data.tvCode !== code) socket.leave('tv:' + socket.data.tvCode);
        socket.join('tv:' + code);
        socket.data.tvCode = code;
        socket.data.tvRole = 'phone';
        socket.to('tv:' + code).emit('tvPaired');
        reply(callback, { ok: true });
        console.log('Phone joined TV:', code);
    });

    socket.on('tvState', (state) => {
        if (socket.data.tvRole !== 'phone' || !socket.data.tvCode) return;
        if (!state || typeof state !== 'object') return;
        socket.to('tv:' + socket.data.tvCode).emit('tvState', state);
    });

    socket.on('tvLeave', () => {
        if (socket.data.tvRole === 'phone' && socket.data.tvCode) {
            const code = socket.data.tvCode;
            socket.leave('tv:' + code);
            socket.data.tvCode = null; socket.data.tvRole = null;
            notifyIfNoPhoneLeft(code);
        }
    });

    socket.on('createRoom', (callback) => {
        // Alten Raum sauber schließen (Mitspieler*in wird informiert)
        if (socket.data.roomCode) closeRoom(socket.data.roomCode, socket);
        let code;
        do { code = generateRoomCode(); } while (rooms[code]);
        rooms[code] = { players: [socket.id], graceTimers: {} };
        socket.join(code);
        socket.data.roomCode = code;
        socket.data.playerNumber = 1;
        reply(callback, { code: code });
        console.log('Room created:', code);
    });

    socket.on('joinRoom', (code, callback) => {
        if (!code || typeof code !== 'string') return reply(callback, { error: 'Ungültiger Code' });
        code = code.toUpperCase().trim();
        const room = rooms[code];
        if (!room) return reply(callback, { error: 'Raum nicht gefunden' });
        if (room.players.includes(socket.id)) return reply(callback, { error: 'Du bist bereits in diesem Raum' });
        if (room.players.length >= 2) return reply(callback, { error: 'Raum ist voll' });
        // War der Client noch in einem anderen Raum, diesen zuerst schließen
        if (socket.data.roomCode) closeRoom(socket.data.roomCode, socket);
        room.players.push(socket.id);
        socket.join(code);
        socket.data.roomCode = code;
        socket.data.playerNumber = 2;
        reply(callback, { ok: true });
        io.to(code).emit('roomReady');
        console.log('Player 2 joined room:', code);
    });

    socket.on('leaveRoom', () => {
        if (socket.data.roomCode) closeRoom(socket.data.roomCode, socket);
    });

    socket.on('gameAction', (action) => {
        const code = socket.data.roomCode;
        if (!code || !rooms[code]) return;
        if (!action || typeof action !== 'object' || !ALLOWED_ACTIONS.has(action.type)) return;

        // Würfel-Werte serverseitig generieren
        if (action.type === 'rollDice' || action.type === 'useRestart') {
            if (!isValidDiceCount(action.diceCount)) return;
            action.diceValues = rollDiceValues(action.diceCount);
        }
        if (action.type === 'rerollDie') {
            action.newValue = Math.floor(Math.random() * 6) + 1;
        }
        action.player = socket.data.playerNumber;
        io.to(code).emit('gameAction', action);
    });

    socket.on('disconnect', (reason) => {
        console.log('Client disconnected:', socket.id, reason);
        // TV-Kopplung
        const tvCode = socket.data.tvCode;
        if (tvCode && tvRooms[tvCode]) {
            if (socket.data.tvRole === 'phone') {
                notifyIfNoPhoneLeft(tvCode);
            } else if (socket.data.tvRole === 'tv') {
                const tvr = tvRooms[tvCode];
                tvr.graceTimer = setTimeout(() => {
                    io.to('tv:' + tvCode).emit('tvLost');
                    delete tvRooms[tvCode];
                }, RECONNECT_GRACE_MS);
            }
        }
        const code = socket.data.roomCode;
        const room = code && rooms[code];
        if (!room) return;

        // Bewusst verlassen (Menü, Tab geschlossen) → sofort beenden
        if (reason === 'client namespace disconnect' || reason === 'server namespace disconnect') {
            closeRoom(code, socket);
            return;
        }
        // Sonst: Verbindung verloren → Mitspieler*in informieren und Gnadenfrist abwarten
        socket.to(code).emit('playerConnectionLost');
        room.graceTimers[socket.id] = setTimeout(() => {
            delete room.graceTimers[socket.id];
            closeRoom(code);
        }, RECONNECT_GRACE_MS);
    });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
    console.log('Server running on port ' + PORT);
});
