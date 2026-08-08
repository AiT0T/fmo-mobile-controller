const fs = require('fs');
const http = require('http');
const path = require('path');

const WEB_ROOT = path.resolve(__dirname, 'www');
const PORT = Number(process.env.FMO_PREVIEW_PORT || 8080);
const HOST = process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1';
const MIME_TYPES = {
    '.css': 'text/css; charset=utf-8',
    '.glb': 'model/gltf-binary',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.wasm': 'application/wasm'
};

function resolveFile(requestUrl) {
    const url = new URL(requestUrl, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(WEB_ROOT, relative);

    if (file !== WEB_ROOT && !file.startsWith(`${WEB_ROOT}${path.sep}`)) return null;
    return file;
}

const server = http.createServer((request, response) => {
    if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405, { Allow: 'GET, HEAD' });
        response.end('Method Not Allowed');
        return;
    }

    let file;
    try {
        file = resolveFile(request.url);
    } catch (error) {
        response.writeHead(400);
        response.end('Bad Request');
        return;
    }

    if (!file) {
        response.writeHead(403);
        response.end('Forbidden');
        return;
    }

    fs.stat(file, (error, stats) => {
        if (error || !stats.isFile()) {
            response.writeHead(404);
            response.end('Not Found');
            return;
        }

        const contentType = MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
        response.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': 'no-store'
        });

        if (request.method === 'HEAD') {
            response.end();
            return;
        }

        fs.createReadStream(file).pipe(response);
    });
});

server.listen(PORT, HOST, () => {
    console.log(`FMO preview: http://localhost:${PORT}`);
    if (HOST === '0.0.0.0') {
        console.log(`LAN mode: open http://<电脑局域网IP>:${PORT}/mobileindex.html on your phone.`);
    }
    console.log('Press Ctrl+C to stop.');
});
