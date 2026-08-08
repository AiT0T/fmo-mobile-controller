const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname);
const SOURCE_DIR = path.join(PROJECT_ROOT, 'www');
const CORDOVA_PROJECT_DIR = path.join(PROJECT_ROOT, 'cordova_app');
const DEST_DIR = path.join(CORDOVA_PROJECT_DIR, 'www');
const ARTIFACTS_DIR = path.join(PROJECT_ROOT, 'artifacts');
const ENTRY_PAGES = ['index.html', 'pcindex.html', 'mobileindex.html'];
const HTML_PAGES = ['index.html', 'pcindex.html', 'mobileindex.html', 'map.html'];
const PREPARE_ONLY = process.argv.includes('--prepare-only');
const RELEASE_BUILD = process.argv.includes('--release');

const CSP = [
    "default-src 'self' data: blob:",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://unpkg.com https://cdn.bootcdn.net https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://cdn.bootcdn.net",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' http: https: ws: wss:",
    "font-src 'self' data:",
    "worker-src 'self' blob: https://www.gstatic.com",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
].join('; ');

function assertProjectChild(target) {
    const resolved = path.resolve(target);
    if (!resolved.startsWith(`${PROJECT_ROOT}${path.sep}`)) {
        throw new Error(`Refusing to modify a path outside the project: ${resolved}`);
    }
    return resolved;
}

function resetDirectory(target) {
    const resolved = assertProjectChild(target);
    fs.rmSync(resolved, { recursive: true, force: true });
    fs.mkdirSync(resolved, { recursive: true });
}

function copyWebAssets() {
    if (!fs.existsSync(SOURCE_DIR)) {
        throw new Error(`Web source directory is missing: ${SOURCE_DIR}`);
    }
    if (!fs.existsSync(CORDOVA_PROJECT_DIR)) {
        throw new Error(`Cordova project is missing: ${CORDOVA_PROJECT_DIR}`);
    }

    resetDirectory(DEST_DIR);
    fs.cpSync(SOURCE_DIR, DEST_DIR, { recursive: true });
}

function injectCsp(html) {
    if (html.includes('Content-Security-Policy')) return html;
    const meta = `    <meta http-equiv="Content-Security-Policy" content="${CSP}">\n`;
    return html.replace(/<\/head>/i, `${meta}</head>`);
}

function injectCordova(html) {
    if (html.includes('src="cordova.js"') || html.includes("src='cordova.js'")) return html;
    const script = '    <script src="cordova.js"></script>\n';
    const moduleScript = /\s*<script\s+type=["']module["']/i;
    if (moduleScript.test(html)) return html.replace(moduleScript, `\n${script}$&`);
    return html.replace(/<\/body>/i, `${script}</body>`);
}

function postProcessHtml() {
    for (const page of HTML_PAGES) {
        const file = path.join(DEST_DIR, page);
        if (!fs.existsSync(file)) throw new Error(`Expected HTML entry is missing: ${file}`);

        let html = fs.readFileSync(file, 'utf8');
        html = injectCsp(html);
        if (ENTRY_PAGES.includes(page)) html = injectCordova(html);
        fs.writeFileSync(file, html, 'utf8');
    }
}

function findCordovaCommand() {
    const executable = process.platform === 'win32' ? 'cordova.cmd' : 'cordova';
    const local = path.join(CORDOVA_PROJECT_DIR, 'node_modules', '.bin', executable);
    return fs.existsSync(local) ? local : executable;
}

function buildAndroid() {
    const args = ['build', 'android', RELEASE_BUILD ? '--release' : '--debug'];
    const result = spawnSync(findCordovaCommand(), args, {
        cwd: CORDOVA_PROJECT_DIR,
        stdio: 'inherit',
        shell: false
    });

    if (result.error && result.error.code === 'ENOENT') {
        throw new Error('Cordova CLI was not found. Install it, then rerun the build command.');
    }
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Cordova build failed with exit code ${result.status}.`);

    const variant = RELEASE_BUILD ? 'release' : 'debug';
    const apkName = RELEASE_BUILD ? 'app-release-unsigned.apk' : 'app-debug.apk';
    const apk = path.join(
        CORDOVA_PROJECT_DIR,
        'platforms',
        'android',
        'app',
        'build',
        'outputs',
        'apk',
        variant,
        apkName
    );

    if (fs.existsSync(apk)) {
        fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
        const output = path.join(ARTIFACTS_DIR, `fmo-controller-${variant}.apk`);
        fs.copyFileSync(apk, output);
        console.log(`APK copied to ${output}`);
    } else {
        console.warn(`Build completed, but the expected APK was not found at ${apk}`);
    }
}

function main() {
    console.log('[1/2] Preparing Cordova web assets...');
    copyWebAssets();
    postProcessHtml();
    console.log(`Prepared ${DEST_DIR}`);

    if (PREPARE_ONLY) {
        console.log('[2/2] Prepare-only mode complete.');
        return;
    }

    console.log(`[2/2] Building Android (${RELEASE_BUILD ? 'release' : 'debug'})...`);
    buildAndroid();
}

try {
    main();
} catch (error) {
    console.error(`Build failed: ${error.message}`);
    process.exitCode = 1;
}
