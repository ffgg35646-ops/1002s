"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LanServer = exports.DEFAULT_LAN_PORT = void 0;
exports.lanAddresses = lanAddresses;
const node_http_1 = require("node:http");
const node_os_1 = require("node:os");
exports.DEFAULT_LAN_PORT = 8088;
const MAX_BODY = 30 * 1024 * 1024;
/** This PC's addresses on the local network (Wi-Fi / cable), best guess first. */
function lanAddresses() {
    const out = [];
    for (const [name, list] of Object.entries((0, node_os_1.networkInterfaces)())) {
        for (const a of list ?? []) {
            if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.'))
                continue;
            // virtual adapters (VirtualBox, VMware, Hyper-V, WSL) are listed last: a phone cannot reach them
            const virtual = /virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|loopback/i.test(name);
            out.push((virtual ? '~' : '') + a.address);
        }
    }
    const score = (ip) => (ip.startsWith('~') ? 3 : /^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : 2);
    return out.sort((a, b) => score(a) - score(b)).map((ip) => ip.replace(/^~/, ''));
}
class LanServer {
    serve;
    check;
    server = null;
    clients = new Set();
    ping = null;
    lastError = '';
    port = exports.DEFAULT_LAN_PORT;
    constructor(serve, check) {
        this.serve = serve;
        this.check = check;
    }
    status(enabled) {
        return { enabled, running: !!this.server?.listening, port: this.port, urls: lanAddresses().map((ip) => `http://${ip}:${this.port}`), error: this.lastError };
    }
    async start(port) {
        if (this.server?.listening && this.port === port)
            return;
        await this.stop();
        this.port = port;
        this.lastError = '';
        const server = (0, node_http_1.createServer)((req, res) => { void this.onRequest(req, res); });
        server.headersTimeout = 30_000;
        server.requestTimeout = 120_000;
        await new Promise((resolve) => {
            server.once('error', (error) => {
                this.lastError = error.code === 'EADDRINUSE' ? `المنفذ ${port} مستخدم من برنامج آخر — اختر رقماً آخر` : error.message;
                this.server = null;
                resolve();
            });
            server.listen(port, '0.0.0.0', () => { this.server = server; resolve(); });
        });
        if (this.server && !this.ping)
            this.ping = setInterval(() => this.heartbeat(), 25_000);
    }
    async stop() {
        for (const c of this.clients) {
            try {
                c.res.end();
            }
            catch { /* already closed */ }
        }
        this.clients.clear();
        if (this.ping) {
            clearInterval(this.ping);
            this.ping = null;
        }
        const s = this.server;
        this.server = null;
        if (s)
            await new Promise((resolve) => s.close(() => resolve()));
    }
    /** Saved changes, sent to the phones that are signed in and allowed to see that kind of record. */
    broadcast(events) {
        if (!this.clients.size)
            return;
        for (const c of [...this.clients]) {
            if (!this.check.staff(c.token)) {
                this.drop(c);
                continue;
            }
            const mine = events.filter((e) => this.check.canRead(c.token, e.entity));
            if (mine.length)
                this.write(c, `data: ${JSON.stringify(mine)}\n\n`);
        }
    }
    heartbeat() { for (const c of [...this.clients])
        this.write(c, ': ping\n\n'); }
    write(c, text) { try {
        c.res.write(text);
    }
    catch {
        this.drop(c);
    } }
    drop(c) { this.clients.delete(c); try {
        c.res.end();
    }
    catch { /* closed */ } }
    async onRequest(req, res) {
        const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
        try {
            const url = new URL(req.url ?? '/', 'http://local');
            if (url.pathname === '/api/local/events')
                return this.events(url, req, res);
            const chunks = [];
            let size = 0;
            for await (const chunk of req) {
                size += chunk.length;
                if (size > MAX_BODY) {
                    res.writeHead(413).end('Too large');
                    return;
                }
                chunks.push(chunk);
            }
            const headers = new Headers();
            for (const [k, v] of Object.entries(req.headers))
                if (v !== undefined)
                    headers.set(k, Array.isArray(v) ? v.join(', ') : v);
            const method = req.method ?? 'GET';
            const request = new Request(url.toString(), { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks) });
            const response = await this.serve(request, { ip });
            const out = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
            response.headers.forEach((v, k) => { out[k] = v; });
            res.writeHead(response.status, out);
            res.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
        }
        catch (error) {
            console.error('lan request', req.url, error);
            if (!res.headersSent)
                res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('خطأ داخلي');
        }
    }
    // Live updates for a phone's browser (EventSource cannot send headers, so the session token comes in the address)
    events(url, req, res) {
        const token = url.searchParams.get('t') ?? '';
        if (!token || !this.check.staff(token)) {
            res.writeHead(401).end();
            return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 4000\n\n');
        const client = { res, token };
        this.clients.add(client);
        req.on('close', () => this.clients.delete(client));
    }
}
exports.LanServer = LanServer;
