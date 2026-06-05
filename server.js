'use strict';
const http = require('http');
const fs   = require('fs');
const path = require('path');
const os   = require('os');

const PORT = 5500;
const DIR  = __dirname;

// ── SSE clients (scorebug instances listening for commands) ──
let sseClients = [];

// ── Last known live state (pushed by scorebug, read by controller) ──
let liveState = {};

function broadcast(obj) {
  const msg = `data: ${JSON.stringify(obj)}\n\n`;
  sseClients = sseClients.filter(c => !c.writableEnded);
  sseClients.forEach(c => { try { c.write(msg); } catch (_) {} });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript',
  '.css':  'text/css',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
  '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  const url   = new URL(req.url, 'http://localhost');
  const route = url.pathname;

  // CORS — allow phone on local network
  res.setHeader('Access-Control-Allow-Origin',  '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // ── GET /events — scorebug subscribes for commands ──────
  if (route === '/events') {
    res.writeHead(200, {
      'Content-Type':  'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection':    'keep-alive',
    });
    res.write(':connected\n\n');
    sseClients.push(res);
    req.on('close', () => { sseClients = sseClients.filter(c => c !== res); });
    return;
  }

  // ── POST /cmd — controller sends a command ───────────────
  if (req.method === 'POST' && route === '/cmd') {
    readBody(req, body => {
      try { broadcast(JSON.parse(body)); } catch (_) {}
      res.writeHead(200); res.end('ok');
    });
    return;
  }

  // ── POST /state — scorebug pushes live score ─────────────
  if (req.method === 'POST' && route === '/state') {
    readBody(req, body => {
      try { liveState = JSON.parse(body); } catch (_) {}
      res.writeHead(200); res.end('ok');
    });
    return;
  }

  // ── GET /state — controller polls live score ─────────────
  if (route === '/state') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(liveState));
    return;
  }

  // ── Static file serving ───────────────────────────────────
  const filePath =
    route === '/'           ? 'index.html'      :
    route === '/controller' ? 'controller.html' :
    route.slice(1);

  const full = path.join(DIR, filePath);

  // Security: stay inside project directory
  if (!full.startsWith(DIR)) { res.writeHead(403); res.end(); return; }

  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain' });
    res.end(data);
  });
});

function readBody(req, cb) {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end',  ()    => cb(body));
}

server.listen(PORT, '0.0.0.0', () => {
  // Find local network IP for phone URL
  let localIP = 'localhost';
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const i of ifaces) {
      if (i.family === 'IPv4' && !i.internal) { localIP = i.address; break; }
    }
  }

  const pad = s => s.padEnd(38);
  console.log('\n╔════════════════════════════════════════╗');
  console.log('║     AFL SCOREBUG  —  SERVER READY      ║');
  console.log('╠════════════════════════════════════════╣');
  console.log(`║  OBS / Browser:                        ║`);
  console.log(`║    http://localhost:${PORT}               ║`);
  console.log(`║                                        ║`);
  console.log(`║  Phone controller:                     ║`);
  console.log(`║    http://${pad(localIP + ':' + PORT + '/controller')}║`);
  console.log('╚════════════════════════════════════════╝\n');
  console.log('  Ctrl+C to stop\n');
});
