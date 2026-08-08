'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { URL } = require('node:url');

const config = {
    port: Number(process.env.PORT || 8080),
    upstreamHost: process.env.UPSTREAM_HOST || '192.168.1.88',
    upstreamPort: Number(process.env.UPSTREAM_PORT || 80),
    allowedOrigin: process.env.ALLOWED_ORIGIN || 'https://fmo.jzqhome.top',
    passwordSalt: process.env.GATEWAY_PASSWORD_SALT || '',
    passwordHash: process.env.GATEWAY_PASSWORD_HASH || '',
    sessionSecret: process.env.GATEWAY_SESSION_SECRET || '',
    sessionMaxAge: Number(process.env.GATEWAY_SESSION_MAX_AGE || 34560000)
};

const cookieName = '__Host-fmo_session';
const allowedWebSocketPaths = new Set(['/ws', '/audio', '/events']);

function requireConfiguration() {
    const missing = [];
    if (!config.passwordSalt) missing.push('GATEWAY_PASSWORD_SALT');
    if (!config.passwordHash) missing.push('GATEWAY_PASSWORD_HASH');
    if (!config.sessionSecret) missing.push('GATEWAY_SESSION_SECRET');
    if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

function safeEqualHex(actual, expected) {
    try {
        const left = Buffer.from(actual, 'hex');
        const right = Buffer.from(expected, 'hex');
        return left.length === right.length && crypto.timingSafeEqual(left, right);
    } catch {
        return false;
    }
}

function passwordMatches(password) {
    const derived = crypto.scryptSync(password, config.passwordSalt, 32).toString('hex');
    return safeEqualHex(derived, config.passwordHash);
}

function expectedSessionToken() {
    return crypto.createHmac('sha256', config.sessionSecret).update('fmo-gateway-session-v1').digest('hex');
}

function sessionCookie() {
    return `${cookieName}=${expectedSessionToken()}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${config.sessionMaxAge}`;
}

function parseCookies(header = '') {
    const cookies = Object.create(null);
    for (const part of header.split(';')) {
        const separator = part.indexOf('=');
        if (separator < 1) continue;
        const name = part.slice(0, separator).trim();
        const value = part.slice(separator + 1).trim();
        cookies[name] = value;
    }
    return cookies;
}

function isAuthenticated(req) {
    const token = parseCookies(req.headers.cookie)[cookieName] || '';
    const expected = expectedSessionToken();
    return token.length === expected.length && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expected));
}

function addSecurityHeaders(res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
}

function addCorsHeaders(req, res) {
    if (req.headers.origin === config.allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', config.allowedOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
    }
}

function sendJson(req, res, status, body) {
    addSecurityHeaders(res);
    addCorsHeaders(req, res);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
}

function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function loginPage(returnOrigin, error = '') {
    const errorHtml = error ? `<p class="error">${escapeHtml(error)}</p>` : '';
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FMO 安全登录</title><style>body{margin:0;background:#111;color:#eee;font-family:system-ui;display:grid;place-items:center;min-height:100vh}.card{width:min(390px,calc(100% - 40px));padding:28px;border:1px solid #3a3a3a;border-radius:14px;background:#1c1c1c}h1{margin:0 0 8px;color:#ff9700;font-size:24px}p{color:#bbb}input,button{box-sizing:border-box;width:100%;padding:12px;margin-top:12px;border-radius:8px;font-size:16px}input{color:#fff;background:#111;border:1px solid #555}button{cursor:pointer;border:0;background:#ff9700;color:#111;font-weight:700}.error{color:#ff6b6b}</style></head><body><main class="card"><h1>FMO Controller</h1><p>请输入飞牛网关访问密码。</p>${errorHtml}<form method="post" action="/login"><input type="hidden" name="return_origin" value="${escapeHtml(returnOrigin)}"><input name="password" type="password" autocomplete="current-password" autofocus required aria-label="访问密码"><button type="submit">登录并连接</button></form></main></body></html>`;
}

function authorizedPage(returnOrigin) {
    const notify = returnOrigin
        ? `<script>if(window.opener){window.opener.postMessage('fmo-gateway-authenticated',${JSON.stringify(returnOrigin)});window.close()}</script>`
        : '';
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FMO 已授权</title><style>body{margin:0;background:#111;color:#eee;font-family:system-ui;display:grid;place-items:center;min-height:100vh}.card{width:min(390px,calc(100% - 40px));padding:28px;border:1px solid #3a3a3a;border-radius:14px;background:#1c1c1c}h1{color:#ff9700}</style></head><body><main class="card"><h1>已授权</h1><p>现在可以返回 FMO Controller。</p></main>${notify}</body></html>`;
}

function validatedReturnOrigin(value) {
    return value === config.allowedOrigin ? value : '';
}

function readForm(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', chunk => {
            body += chunk;
            if (body.length > 8192) {
                reject(new Error('Request body too large'));
                req.destroy();
            }
        });
        req.on('end', () => resolve(new URLSearchParams(body)));
        req.on('error', reject);
    });
}

function writeLoginPage(res, status, returnOrigin, error = '') {
    addSecurityHeaders(res);
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(loginPage(returnOrigin, error));
}

function validWebSocketUpgrade(req) {
    const connection = String(req.headers.connection || '').toLowerCase();
    return String(req.headers.upgrade || '').toLowerCase() === 'websocket' && connection.split(',').some(value => value.trim() === 'upgrade');
}

function proxyUpgrade(req, clientSocket, head) {
    let pathname;
    try {
        pathname = new URL(req.url, 'http://gateway.local').pathname;
    } catch {
        clientSocket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        return;
    }

    if (!isAuthenticated(req)) {
        clientSocket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
    }
    if (!allowedWebSocketPaths.has(pathname) || !validWebSocketUpgrade(req)) {
        clientSocket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
    }

    const upstream = net.createConnection({ host: config.upstreamHost, port: config.upstreamPort });
    upstream.setTimeout(15000);
    upstream.once('connect', () => {
        const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`, `Host: ${config.upstreamHost}`];
        const excluded = new Set(['host', 'cookie', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto']);
        for (const [name, value] of Object.entries(req.headers)) {
            if (excluded.has(name) || name.startsWith('cf-') || value == null) continue;
            for (const item of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${item}`);
        }
        upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
        if (head.length) upstream.write(head);
        clientSocket.pipe(upstream);
        upstream.pipe(clientSocket);
    });
    upstream.once('timeout', () => upstream.destroy(new Error('Upstream timeout')));
    upstream.once('error', () => {
        if (!clientSocket.destroyed) clientSocket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    });
    clientSocket.once('error', () => upstream.destroy());
}

requireConfiguration();

const server = http.createServer(async (req, res) => {
    const requestUrl = new URL(req.url, 'http://gateway.local');

    if (req.method === 'GET' && requestUrl.pathname === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end('ok');
        return;
    }
    if (req.method === 'OPTIONS' && requestUrl.pathname === '/auth/status') {
        addSecurityHeaders(res);
        addCorsHeaders(req, res);
        res.writeHead(req.headers.origin === config.allowedOrigin ? 204 : 403, {
            'Access-Control-Allow-Methods': 'GET',
            'Access-Control-Allow-Headers': 'Content-Type'
        });
        res.end();
        return;
    }
    if (req.method === 'GET' && requestUrl.pathname === '/auth/status') {
        const authenticated = isAuthenticated(req);
        if (authenticated) res.setHeader('Set-Cookie', sessionCookie());
        sendJson(req, res, authenticated ? 200 : 401, { authenticated });
        return;
    }
    if (req.method === 'GET' && requestUrl.pathname === '/') {
        const returnOrigin = validatedReturnOrigin(requestUrl.searchParams.get('return_origin') || '');
        if (isAuthenticated(req)) {
            addSecurityHeaders(res);
            res.setHeader('Set-Cookie', sessionCookie());
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(authorizedPage(returnOrigin));
            return;
        }
        writeLoginPage(res, 200, returnOrigin);
        return;
    }
    if (req.method === 'POST' && requestUrl.pathname === '/login') {
        try {
            const form = await readForm(req);
            const returnOrigin = validatedReturnOrigin(form.get('return_origin') || '');
            if (!passwordMatches(form.get('password') || '')) {
                writeLoginPage(res, 401, returnOrigin, '密码不正确，请重试。');
                return;
            }
            res.writeHead(303, { 'Set-Cookie': sessionCookie(), Location: `/?return_origin=${encodeURIComponent(returnOrigin)}`, 'Cache-Control': 'no-store' });
            res.end();
        } catch {
            writeLoginPage(res, 400, '', '请求无效，请重试。');
        }
        return;
    }

    addSecurityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
});

server.on('upgrade', proxyUpgrade);
server.listen(config.port, '0.0.0.0', () => {
    console.log(`FMO authenticated gateway listening on ${config.port}`);
});
