'use strict';
// HTTP static server + WebSocket endpoint for 關門時間 prototype.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const game = require('./game');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA_FILES = {
  '/data/story.json': path.join(ROOT, 'data', 'story.json'),
};
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

function notFound(res, code) {
  res.writeHead(code || 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(code === 405 ? 'Method Not Allowed' : 'Not Found');
}

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return notFound(res);
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') return res.end();
    const rs = fs.createReadStream(file);
    rs.on('error', () => res.destroy());
    rs.pipe(res);
  });
}

function httpHandler(req, res) {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res, 405);
    let pathname;
    try {
      pathname = decodeURIComponent((req.url || '/').split('?')[0].split('#')[0]);
    } catch (e) {
      return notFound(res);
    }
    if (pathname.includes('\0') || pathname.includes('\\')) return notFound(res);
    if (pathname === '/') return serveFile(req, res, path.join(PUBLIC, 'pc.html'));
    if (Object.prototype.hasOwnProperty.call(DATA_FILES, pathname)) return serveFile(req, res, DATA_FILES[pathname]);
    if (pathname.startsWith('/data/')) return notFound(res);
    const segs = pathname.split('/').filter(Boolean);
    if (segs.some((s) => s === '..' || s === '.' || s.startsWith('.'))) return notFound(res);
    let file = path.resolve(PUBLIC, '.' + path.posix.normalize('/' + segs.join('/')));
    if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) return notFound(res);
    if (pathname.endsWith('/')) file = path.join(file, 'index.html');
    return serveFile(req, res, file);
  } catch (e) {
    try {
      notFound(res, 500);
    } catch (e2) {
      /* ignore */
    }
  }
}

function lanIp() {
  try {
    const ifs = os.networkInterfaces();
    for (const name of Object.keys(ifs)) {
      for (const a of ifs[name] || []) {
        if ((a.family === 'IPv4' || a.family === 4) && !a.internal) return a.address;
      }
    }
  } catch (e) {
    /* ignore */
  }
  return null;
}

function hostFromHeader(h) {
  if (typeof h !== 'string' || !h) return null;
  let host = h.trim();
  if (host.startsWith('[')) {
    const i = host.indexOf(']');
    return i > 0 ? host.slice(0, i + 1) : null;
  }
  host = host.split(':')[0];
  return host || null;
}

const qrCache = new Map();
async function qrSvgFor(url) {
  if (qrCache.has(url)) return qrCache.get(url);
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  if (qrCache.size > 50) qrCache.clear();
  qrCache.set(url, svg);
  return svg;
}

async function onHello(ws, msg, req, port) {
  const role = msg.role;
  if (role !== 'pc' && role !== 'phone') return;
  const envDev = process.env.DEV === '1';
  let room = null;
  const code = game.normCode(msg.room);
  if (role === 'pc') {
    room = code ? game.getRoom(code) : null;
    if (!room) room = game.createRoom(code, !!msg.dev || envDev);
    if (!room) return game.send(ws, { t: 'error', msg: 'SERVER_FULL' });
  } else {
    room = code ? game.getRoom(code) : null;
    if (!room) return game.send(ws, { t: 'error', msg: 'ROOM_NOT_FOUND' });
  }
  if (envDev) room.dev = true;

  // leaving a previous room (client switched rooms on the same socket)
  if (ws.room && ws.room !== room) ws.room.detach(ws.role, ws);
  const old = room.attach(role, ws);
  ws.role = role;
  ws.room = room;
  if (old) {
    old.room = null;
    old.role = null;
    try {
      old.close(4000, 'replaced');
    } catch (e) {
      /* ignore */
    }
  }

  const welcome = { t: 'welcome', role, room: room.code, dev: room.dev };
  if (role === 'pc') {
    const host = lanIp() || hostFromHeader(req && req.headers && req.headers.host) || 'localhost';
    welcome.joinUrl = `http://${host}:${port()}/phone.html?room=${room.code}${room.dev ? '&dev=1' : ''}`;
    try {
      welcome.qrSvg = await qrSvgFor(welcome.joinUrl);
    } catch (e) {
      welcome.qrSvg = '';
    }
  }
  if (ws.room !== room) return; // socket moved/closed while generating QR
  game.send(ws, welcome);
  room.sendLobby();
  room.sendInitial(role);
}

function start(opts) {
  opts = opts || {};
  const port = opts.port !== undefined ? opts.port : Number(process.env.PORT) || 3000;
  const server = http.createServer(httpHandler);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  let listenPort = port;

  server.on('upgrade', (req, socket, head) => {
    let p = '';
    try {
      p = (req.url || '').split('?')[0];
    } catch (e) {
      /* ignore */
    }
    if (p !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.role = null;
    ws.room = null;
    ws.queue = Promise.resolve();
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('error', () => {});
    ws.on('message', (data) => {
      ws.queue = ws.queue
        .then(async () => {
          let msg;
          try {
            msg = JSON.parse(data.toString());
          } catch (e) {
            return;
          }
          if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
          if (msg.t === 'ping') return game.send(ws, { t: 'pong' });
          if (msg.t === 'hello') return onHello(ws, msg, req, () => listenPort);
          if (!ws.room || !ws.role) return;
          ws.room.handle(ws.role, msg);
        })
        .catch((e) => {
          console.error('message error', e && e.message);
        });
    });
    ws.on('close', () => {
      try {
        if (ws.room && ws.role) ws.room.detach(ws.role, ws);
      } catch (e) {
        /* ignore */
      }
      ws.room = null;
    });
  });

  game.resetTickClock();
  const tickTimer = setInterval(game.stepAll, 1000 / 30);
  const hbTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch (e) {
        /* ignore */
      }
    }
  }, 30000);

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, opts.host, () => {
      listenPort = server.address().port;
      resolve({
        server,
        port: listenPort,
        close() {
          clearInterval(tickTimer);
          clearInterval(hbTimer);
          for (const ws of wss.clients) ws.terminate();
          wss.close();
          return new Promise((r) => {
            server.close(() => r());
            if (server.closeAllConnections) server.closeAllConnections();
          });
        },
      });
    });
  });
}

module.exports = { start };

if (require.main === module) {
  start()
    .then((s) => {
      console.log(`關門時間 server listening on http://localhost:${s.port}  (LAN: ${lanIp() || 'n/a'})`);
      if (process.env.DEV === '1') console.log('DEV mode: dev commands enabled for all rooms');
    })
    .catch((e) => {
      console.error('failed to start', e);
      process.exit(1);
    });
  process.on('uncaughtException', (e) => console.error('uncaught', e));
  process.on('unhandledRejection', (e) => console.error('unhandled', e));
}
