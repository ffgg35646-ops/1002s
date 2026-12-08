"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PRINT_AGENT_PORT = void 0;
exports.startPrintAgent = startPrintAgent;
const node_child_process_1 = require("node:child_process");
const node_http_1 = require("node:http");
const node_fs_1 = require("node:fs");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
/**
 * Built-in print service (same API the POS front end expects at http://127.0.0.1:17777):
 *   GET  /health            → { ok }
 *   GET  /printers          → { ok, printers: [{ name, driver, port, status, isDefault }] }
 *   GET  /check?printer=…   → { ok, found }
 *   POST /print {printer, data(base64 ESC/POS)} → { ok }
 * Raw bytes go straight to the Windows spooler (RAW datatype), so receipts print and cut
 * exactly as the front end formats them. Only the app itself (origin app://local) may call it.
 */
exports.PRINT_AGENT_PORT = 17777;
const ALLOWED_ORIGIN = 'app://local';
const RAW_PRINT_PS = String.raw `
param([string]$Printer, [string]$Path)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class RawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int level, DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] buf, int len, out int written);
  public static void Send(string printer, byte[] bytes) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("OpenPrinter failed: " + Marshal.GetLastWin32Error());
    try {
      var di = new DOCINFO { pDocName = "POS Receipt", pDataType = "RAW" };
      if (StartDocPrinter(h, 1, di) == 0) throw new Exception("StartDocPrinter failed: " + Marshal.GetLastWin32Error());
      StartPagePrinter(h);
      int written;
      if (!WritePrinter(h, bytes, bytes.Length, out written)) throw new Exception("WritePrinter failed: " + Marshal.GetLastWin32Error());
      EndPagePrinter(h);
      EndDocPrinter(h);
    } finally { ClosePrinter(h); }
  }
}
"@
[RawPrinter]::Send($Printer, [System.IO.File]::ReadAllBytes($Path))
`;
function sendRaw(printer, bytes) {
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'pos-print-'));
    const script = (0, node_path_1.join)(dir, 'raw.ps1');
    const data = (0, node_path_1.join)(dir, 'job.bin');
    (0, node_fs_1.writeFileSync)(script, RAW_PRINT_PS, 'utf8');
    (0, node_fs_1.writeFileSync)(data, bytes);
    return new Promise((resolve, reject) => {
        (0, node_child_process_1.execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Printer', printer, '-Path', data], { windowsHide: true, timeout: 25_000 }, (error, _stdout, stderr) => {
            (0, node_fs_1.rmSync)(dir, { recursive: true, force: true });
            if (error)
                reject(new Error((stderr || error.message).trim().split('\n').pop() || 'فشلت الطباعة'));
            else
                resolve();
        });
    });
}
const statusText = (status) => (!status ? '' : status & 0x80 ? 'offline' : status & 0x1 ? 'paused' : status & 0x10 ? 'paper' : 'error');
const opt = (p, key) => String(p.options?.[key] ?? '');
const stateOf = (p) => statusText(Number(opt(p, 'printer-state-flags') || p.status || 0));
const isDefault = (p) => opt(p, 'is-default') === 'true' || Boolean(p.isDefault);
function startPrintAgent(getContents) {
    const server = (0, node_http_1.createServer)(async (req, res) => {
        const origin = req.headers.origin;
        const reply = (status, body) => {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': ALLOWED_ORIGIN, Vary: 'Origin' });
            res.end(JSON.stringify(body));
        };
        if (origin && origin !== ALLOWED_ORIGIN)
            return reply(403, { ok: false, error: 'غير مسموح' });
        if (req.method === 'OPTIONS') {
            res.writeHead(204, { 'Access-Control-Allow-Origin': ALLOWED_ORIGIN, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Print-Token', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600' });
            return res.end();
        }
        const url = new URL(req.url ?? '/', `http://127.0.0.1:${exports.PRINT_AGENT_PORT}`);
        try {
            if (url.pathname === '/health')
                return reply(200, { ok: true, version: 'desktop', platform: process.platform });
            const contents = getContents();
            const printers = contents ? (await contents.getPrintersAsync()) : [];
            // Automated tests only (POS_PRINT_DRY_RUN=<folder>): a virtual XP-80C that saves jobs to files instead of printing.
            const dryRun = process.env.POS_PRINT_DRY_RUN;
            if (dryRun)
                printers.push({ name: 'XP-80C' });
            if (url.pathname === '/printers') {
                return reply(200, { ok: true, printers: printers.map((p) => ({ name: p.name, driver: opt(p, 'printer-make-and-model'), port: opt(p, 'printer-location'), status: stateOf(p), statusRaw: stateOf(p), isDefault: isDefault(p), shared: false })) });
            }
            if (url.pathname === '/check') {
                const name = url.searchParams.get('printer') ?? '';
                const found = printers.find((p) => p.name.toLowerCase() === name.toLowerCase());
                return reply(200, found ? { ok: !stateOf(found), found: true, status: stateOf(found) } : { ok: false, found: false, error: 'الطابعة غير موجودة على هذا الجهاز', hint: 'تأكد من تثبيت تعريف الطابعة في Windows واختر اسمها من القائمة.' });
            }
            if (url.pathname === '/print' && req.method === 'POST') {
                const chunks = [];
                let size = 0;
                for await (const chunk of req) {
                    size += chunk.length;
                    if (size > 8 * 1024 * 1024)
                        return reply(413, { ok: false, error: 'حجم أمر الطباعة كبير جداً' });
                    chunks.push(chunk);
                }
                const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                const printer = String(body.printer ?? '').trim();
                if (!printer)
                    return reply(400, { ok: false, error: 'اختر طابعة أولاً' });
                if (!printers.some((p) => p.name === printer))
                    return reply(400, { ok: false, error: `الطابعة "${printer}" غير موجودة`, hint: 'اختر الطابعة من إعدادات الطباعة.' });
                if (dryRun && printer === 'XP-80C') {
                    (0, node_fs_1.mkdirSync)(dryRun, { recursive: true });
                    (0, node_fs_1.writeFileSync)((0, node_path_1.join)(dryRun, `job-${Date.now()}.bin`), Buffer.from(String(body.data ?? ''), 'base64'));
                    return reply(200, { ok: true });
                }
                await sendRaw(printer, Buffer.from(String(body.data ?? ''), 'base64'));
                return reply(200, { ok: true });
            }
            return reply(404, { ok: false, error: 'مسار غير معروف' });
        }
        catch (error) {
            return reply(500, { ok: false, error: error instanceof Error ? error.message : 'خطأ في خدمة الطباعة' });
        }
    });
    server.on('error', (error) => console.error('print agent:', error.message));
    server.listen(exports.PRINT_AGENT_PORT, '127.0.0.1');
}
