'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const fail = message => { console.error(`[BUILD CHECK FAILED] ${message}`); process.exitCode = 1; };

const main = read('dist-electron/main.js');
const preload = read('dist-electron/preload.js');
const renderer = read('web/assets/app.js');
const db = read('dist-electron/database.js');
const ownerControl = read('dist-electron/owner-control.js');
const localBackend = read('dist-electron/local-backend.js');
const migration = fs.readdirSync(path.join(root, 'electron', 'migrations'))
  .filter(name => name.endsWith('.sql'))
  .map(name => read(path.join('electron', 'migrations', name)))
  .join('\n');
const pkg = JSON.parse(read('package.json'));

// The local POS must boot directly while retaining employee authentication.
for (const forbidden of ['license.isLicensed', 'registerLicenseIpc', 'activationUrl', 'refreshLicense']) {
  if (main.includes(forbidden)) fail(`License gate reference remains in the Electron main process: ${forbidden}`);
}
for (const forbidden of ['licenseStatus', 'activateLicense', 'refreshLicense']) {
  if (preload.includes(forbidden)) fail(`License API remains exposed to the renderer: ${forbidden}`);
}
if (!main.includes("window.loadURL(APP_URL)")) fail('The main window does not load the POS directly.');
if (!main.includes("handle('auth:login'")) fail('Employee login handler is missing.');
if (!main.includes('new owner_control_js_1.OwnerControlLink') || !main.includes('ownerControl.start()')) fail('Owner control synchronization is not started.');
for (const required of ["remote-control.json", "/api/client/sync", "manager-action", "managerStorageVersion: 1", "remoteControlManagerRevision", "remoteControlAuditCursor", "FROM users", "FROM audit_log", "UPDATE users SET name=?", "INSERT INTO audit_log"]) {
  if (!ownerControl.includes(required)) fail(`Owner control link is missing ${required}.`);
}
if (!ownerControl.includes("FROM users") || !ownerControl.includes("FROM audit_log")) fail('Owner control must retain users and audit_log as the authoritative owner account and audit source.');
if (!ownerControl.includes("SELECT id, data FROM app_records WHERE entity='Staff'") || !ownerControl.includes('staffData.pin_hash') || !ownerControl.includes('bcrypt.hashSync(passwordHash, 10)')) fail('Owner manager credentials must also be applied to the actual Staff login record.');
if (!localBackend.includes('this.pinMatches(s, pin)')) fail('The actual Staff login does not verify the owner-managed bcrypt PIN.');
if (!localBackend.includes('staff?.pin_hash')) fail('The actual Staff login does not verify the separate secure PIN hash.');
if (!localBackend.includes('auditManagedMutation')) fail('Manager product/order/staff activity is not being audited.');
if (!localBackend.includes("delete source.pin_hash")) fail('Changing a staff PIN locally must clear the previous secure PIN hash.');
if (!renderer.includes('اتركها فارغة للإبقاء على الحالية')) fail('The staff editor must preserve a password when its edit field is left blank.');

// WhatsApp is deliberately absent from UI actions, routes, storage and local API bridges.
for (const forbidden of ['WhatsappMessageLog', 'whatsapp-logs', 'wa.me', 'whatsapp://', 'C==="whatsapp"']) {
  if (renderer.includes(forbidden)) fail(`WhatsApp UI/action reference remains: ${forbidden}`);
}
if (/CREATE TABLE IF NOT EXISTS\s+whatsapp_log/i.test(migration)) fail('A WhatsApp log table is still created by migrations.');
if (!db.includes("DROP TABLE IF EXISTS whatsapp_log")) fail('Existing databases are not cleaned of the obsolete WhatsApp log table.');
for (const starter of ["code: '1002'", "password: '2222'", "code: '1003'", "password: '3333'"]) {
  if (!db.includes(starter)) fail(`Default cashier/waiter account seed is missing: ${starter}`);
}

if (pkg.main !== 'dist-electron/main.js') fail('The package entry point is not the recovered Electron main process.');
for (const required of ['dist-electron/**/*', 'electron/**/*', 'web/**/*']) {
  if (!pkg.build.files.includes(required)) fail(`Packaging is missing ${required}.`);
}
if (pkg.build.files.includes('dist/**/*')) fail('The separate activation page must not be packaged.');

if (!process.exitCode) console.log('Build integrity checks passed: direct local startup, employee login retained, no machine-license gate, no WhatsApp UI/storage, and recovered app files included.');
