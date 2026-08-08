const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

test('version is consistent across UI and Cordova metadata', () => {
    const pkg = JSON.parse(read('cordova_app/package.json'));
    const lock = JSON.parse(read('cordova_app/package-lock.json'));
    const config = read('cordova_app/config.xml');
    const desktop = read('www/pcindex.html');

    assert.equal(pkg.version, '3.5.0');
    assert.equal(lock.version, pkg.version);
    assert.equal(lock.packages[''].version, pkg.version);
    assert.match(config, /<widget[^>]+version="3\.5\.0"/);
    assert.match(desktop, /data-version="3\.5"/);
    assert.match(desktop, />v3\.5<\/span>/);
});

test('Cordova config keeps LAN access without wildcard navigation', () => {
    const config = read('cordova_app/config.xml');

    assert.doesNotMatch(config, /<allow-navigation\s+href="\*"/);
    assert.doesNotMatch(config, /AndroidInsecureFileModeEnabled/);
    assert.doesNotMatch(config, /<access\s+origin="\*"/);
    assert.match(config, /<access\s+origin="ws:\/\/\*"/);
    assert.match(config, /android:usesCleartextTraffic="true"/);
});

test('current UI paths avoid dynamic HTML injection and wildcard iframe messages', () => {
    const mobile = read('www/mobileindex.html');
    const ui = read('www/js/ui/ui.js');
    const map = read('www/js/ui/map.js');
    const network = read('www/js/core/network.js');

    assert.doesNotMatch(mobile, /await\s+Promise\.all\s*\(/);
    assert.doesNotMatch(mobile, /stationListModal\.innerHTML\s*=\s*this\.stations/);
    assert.doesNotMatch(mobile, /historyList\.innerHTML\s*=\s*history/);
    assert.doesNotMatch(ui, /\.postMessage\([\s\S]*?\},\s*['"]\*['"]\)/);
    assert.doesNotMatch(ui, /tag\.innerHTML\s*=\s*`/);
    assert.doesNotMatch(network, /tag\.innerHTML\s*=\s*`/);
    assert.match(map, /event\.source\s*!==\s*window\.parent/);
    assert.doesNotMatch(map, /const popupContent\s*=\s*`/);
});

test('primary controls use stable vector icons and accessible labels', () => {
    const desktop = read('www/pcindex.html');
    const landing = read('www/index.html');
    const mobile = read('www/mobileindex.html');
    const app = read('www/js/core/app.js');
    const ui = read('www/js/ui/ui.js');
    const unreliableGlyphs = ['📻', '🗺️', '💻', '📱', '🌓', '🌙', '☀️', '★', '☆', '⚙', '⛶', '✕'];

    for (const glyph of unreliableGlyphs) {
        assert.doesNotMatch(`${desktop}\n${landing}\n${mobile}`, new RegExp(glyph, 'u'));
    }
    assert.doesNotMatch(desktop, /M3 16v3a2 2 0 0 0 2-2h3/);
    assert.match(desktop, /id="qso-badge"[^>]+aria-label=/);
    assert.match(desktop, /id="btn-settings-toggle"[^>]+aria-expanded="false"/);
    assert.match(desktop, /id="btn-maximize"[^>]+data-fullscreen="false"/);
    assert.match(desktop, /id="btn-theme"[^>]+aria-label=/);
    assert.match(app, /fullscreenchange/);
    assert.match(app, /dataset\.fullscreen/);
    assert.ok(fs.existsSync(path.join(ROOT, 'www/favicon.png')));
    assert.ok(fs.existsSync(path.join(ROOT, 'www/brand-icon.png')));
    assert.match(desktop, /class="app-brand"/);
    assert.doesNotMatch(desktop, /class="brand app-brand"/);
    assert.doesNotMatch(desktop, /app-brand::before/);
    assert.match(desktop, /<span>FMO CONTROLLER<\/span>/);
    assert.match(desktop, /id="btn-prev"[\s\S]+id="btn-play"[\s\S]+id="btn-next"[\s\S]+id="btn-record"/);
    assert.match(desktop, /class="media-control-btn media-control-primary"/);
    assert.match(desktop, /local-mute-icon-sound/);
    assert.match(desktop, /local-mute-icon-muted/);
    assert.doesNotMatch(ui, /\/\/ Play icon \(Green\)/);
});

test('maintainer and original attribution stay distinct', () => {
    const pkg = JSON.parse(read('cordova_app/package.json'));
    const config = read('cordova_app/config.xml');
    const desktop = read('www/pcindex.html');
    const readme = read('README.md');

    assert.equal(pkg.author, 'BA8AKA');
    assert.match(config, /<author[^>]*>BA8AKA<\/author>/);
    assert.match(desktop, /二次开发与维护/);
    assert.match(desktop, /原始设计与开发/);
    assert.match(desktop, /BG5EIT/);
    assert.match(desktop, /github\.com\/niufox\/fmo-mobile-controller/);
    assert.match(readme, /当前二次开发与维护：\*\*BA8AKA\*\*/);
    assert.match(readme, /原始设计与开发：\*\*BG5EIT\*\*/);
});

test('mobile inline module parses as JavaScript', () => {
    const html = read('www/mobileindex.html');
    const scripts = [...html.matchAll(/<script\s+type="module"[^>]*>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length > 0, 'mobile module script was not found');

    const tempFile = path.join(os.tmpdir(), `fmo-mobile-${process.pid}.mjs`);
    fs.writeFileSync(tempFile, scripts.at(-1)[1], 'utf8');
    try {
        execFileSync(process.execPath, ['--check', tempFile], { stdio: 'pipe' });
    } finally {
        fs.rmSync(tempFile, { force: true });
    }
});

test('landing page inline script parses as JavaScript', () => {
    const html = read('www/index.html');
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length > 0, 'landing page script was not found');

    const tempFile = path.join(os.tmpdir(), `fmo-landing-${process.pid}.js`);
    fs.writeFileSync(tempFile, scripts.at(-1)[1], 'utf8');
    try {
        execFileSync(process.execPath, ['--check', tempFile], { stdio: 'pipe' });
    } finally {
        fs.rmSync(tempFile, { force: true });
    }
});

test('controller initializes even when module loading finishes after DOMContentLoaded', () => {
    const app = read('www/js/core/app.js');

    assert.match(app, /function initializeApp\(\)/);
    assert.match(app, /document\.readyState === 'loading'/);
    assert.match(app, /DOMContentLoaded', initializeApp, \{ once: true \}/);
    assert.match(app, /else \{\s*initializeApp\(\);\s*\}/);
});

test('hosted HTTPS controller authenticates and connects through the FNOS gateway', () => {
    const app = read('www/js/core/app.js');

    assert.match(app, /SECURE_GATEWAY_ORIGIN = 'https:\/\/fmo-device\.jzqhome\.top'/);
    assert.match(app, /SECURE_CONTROLLER_HOST = 'fmo\.jzqhome\.top'/);
    assert.match(app, /window\.open\('about:blank', 'fmo-gateway-login'/);
    assert.match(app, /popup\.location\.replace\(loginUrl\)/);
    assert.match(app, /event\.origin === SECURE_GATEWAY_ORIGIN/);
    assert.match(app, /connectionTarget\(deviceHost\)/);
    assert.match(app, /SECURE_GATEWAY_ORIGIN\.replace\(\/\^https:\//);
});

test('prepare-only build injects Cordova and a constrained CSP', () => {
    execFileSync(process.execPath, ['build.js', '--prepare-only'], {
        cwd: ROOT,
        stdio: 'pipe'
    });

    for (const page of ['index.html', 'pcindex.html', 'mobileindex.html']) {
        const generated = read(`cordova_app/www/${page}`);
        assert.match(generated, /<script src="cordova\.js"><\/script>/);
        assert.match(generated, /Content-Security-Policy/);
        assert.doesNotMatch(generated, /'unsafe-eval'/);
        assert.doesNotMatch(generated, /sdk\.51\.la|LA\.init/);
    }
});

test('preview server serves the web entry page', async t => {
    const port = 18000 + (process.pid % 1000);
    const child = spawn(process.execPath, ['preview.js'], {
        cwd: ROOT,
        env: { ...process.env, FMO_PREVIEW_PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    t.after(() => child.kill());

    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('preview server did not start')), 5000);
        child.stdout.on('data', data => {
            if (data.toString().includes('FMO preview:')) {
                clearTimeout(timer);
                resolve();
            }
        });
        child.once('exit', code => {
            clearTimeout(timer);
            reject(new Error(`preview server exited with code ${code}`));
        });
    });

    const response = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /FMO CONTROLLER/i);
});

test('repository does not track generated APKs or OS metadata', () => {
    const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
        .split(/\r?\n/)
        .filter(Boolean);

    assert.deepEqual(tracked.filter(file => file.endsWith('.DS_Store')), []);
    assert.deepEqual(tracked.filter(file => file.endsWith('.apk')), []);
    assert.deepEqual(tracked.filter(file => file.startsWith('cordova_app/www/')), []);
});
