const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');

function unusedPort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(error => error ? reject(error) : resolve(port));
        });
        server.once('error', reject);
    });
}

function waitForOutput(child, text) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${text}`)), 5000);
        child.stdout.on('data', data => {
            if (data.toString().includes(text)) {
                clearTimeout(timer);
                resolve();
            }
        });
        child.once('exit', code => {
            clearTimeout(timer);
            reject(new Error(`Gateway exited with code ${code}`));
        });
    });
}

function rawRequest(port, request) {
    return new Promise((resolve, reject) => {
        const socket = net.createConnection({ host: '127.0.0.1', port });
        let response = '';
        socket.setEncoding('utf8');
        socket.once('connect', () => socket.write(request));
        socket.on('data', data => {
            response += data;
            if (response.includes('\r\n\r\n')) socket.end();
        });
        socket.once('end', () => resolve(response));
        socket.once('error', reject);
    });
}

test('gateway authenticates HTTP and protects the three WebSocket paths', async t => {
    const gatewayPort = await unusedPort();
    const upstreamPort = await unusedPort();
    let upstreamRequest = '';
    const upstream = net.createServer(socket => {
        socket.setEncoding('utf8');
        socket.once('data', data => {
            upstreamRequest = data;
            socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
        });
    });
    await new Promise((resolve, reject) => {
        upstream.listen(upstreamPort, '127.0.0.1', resolve);
        upstream.once('error', reject);
    });
    t.after(() => upstream.close());

    const password = 'test-password';
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = crypto.scryptSync(password, salt, 32).toString('hex');
    const child = spawn(process.execPath, ['infra/fmo-gateway/gateway.js'], {
        cwd: ROOT,
        env: {
            ...process.env,
            PORT: String(gatewayPort),
            UPSTREAM_HOST: '127.0.0.1',
            UPSTREAM_PORT: String(upstreamPort),
            ALLOWED_ORIGIN: 'https://fmo.jzqhome.top',
            GATEWAY_PASSWORD_SALT: salt,
            GATEWAY_PASSWORD_HASH: passwordHash,
            GATEWAY_SESSION_SECRET: crypto.randomBytes(32).toString('hex')
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    t.after(() => child.kill());
    await waitForOutput(child, 'FMO authenticated gateway listening');

    const status = await fetch(`http://127.0.0.1:${gatewayPort}/auth/status`, {
        headers: { Origin: 'https://fmo.jzqhome.top' }
    });
    assert.equal(status.status, 401);
    assert.equal(status.headers.get('access-control-allow-origin'), 'https://fmo.jzqhome.top');

    const loginPage = await fetch(`http://127.0.0.1:${gatewayPort}/?return_origin=${encodeURIComponent('https://fmo.jzqhome.top')}`);
    const loginHtml = await loginPage.text();
    assert.match(loginHtml, /type="password"/);
    assert.doesNotMatch(loginHtml, /fmo-gateway-authenticated/);

    const login = await fetch(`http://127.0.0.1:${gatewayPort}/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password, return_origin: 'https://fmo.jzqhome.top' })
    });
    assert.equal(login.status, 303);
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /^__Host-fmo_session=[a-f0-9]{64};/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Max-Age=34560000/);
    const cookie = setCookie.split(';', 1)[0];

    const renewed = await fetch(`http://127.0.0.1:${gatewayPort}/`, {
        headers: { Cookie: cookie }
    });
    assert.equal(renewed.status, 200);
    assert.match(renewed.headers.get('set-cookie'), /Max-Age=34560000/);

    const allowed = await rawRequest(gatewayPort,
        'GET /ws HTTP/1.1\r\nHost: gateway.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: test\r\nCookie: ' + cookie + '\r\n\r\n');
    assert.match(allowed, /^HTTP\/1\.1 101 Switching Protocols/);
    assert.match(upstreamRequest, /^GET \/ws HTTP\/1\.1/m);
    assert.doesNotMatch(upstreamRequest, /Cookie:/i);

    const denied = await rawRequest(gatewayPort,
        'GET /audio HTTP/1.1\r\nHost: gateway.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
    assert.match(denied, /^HTTP\/1\.1 401 Unauthorized/);

    const wrongPath = await rawRequest(gatewayPort,
        'GET /admin HTTP/1.1\r\nHost: gateway.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nCookie: ' + cookie + '\r\n\r\n');
    assert.match(wrongPath, /^HTTP\/1\.1 404 Not Found/);
});
