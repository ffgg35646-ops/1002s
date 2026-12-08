'use strict';

const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { request } = require('undici');

const SYNC_INTERVAL_MS = 60_000;
const MAX_LOG_BATCH = 100;
const BCRYPT_HASH = /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/;
const MANAGER_LOG_ENTITIES = new Set([
  'users', 'items', 'categories', 'orders', 'settings', 'shifts',
  'wallets', 'purchases', 'raw_materials', 'customers', 'returns',
  'expenses', 'reservations', 'deliveries', 'suppliers', 'couriers',
  'tables', 'halls', 'invoices', 'payments', 'stock_movements'
]);

function safeJson(value) {
  try { return JSON.parse(value); } catch (_) { return null; }
}

function isManagerUser(user) {
  return !!user && (
    user.role === 'manager' ||
    user.role === 'مدير' ||
    (Array.isArray(user.permissions) && user.permissions.includes('users'))
  );
}

class OwnerControlLink {
  constructor(sqlite, dataDirectory, onManagerUpdated) {
    this.sqlite = sqlite;
    this.onManagerUpdated = typeof onManagerUpdated === 'function' ? onManagerUpdated : null;
    this.configPath = path.join(dataDirectory, 'remote-control.json');
    this.statusPath = path.join(dataDirectory, 'owner-control-status.json');
    this.timer = null;
    this.running = false;
    this.lastError = '';
    this.writeStatus({ status: 'waiting', message: 'في انتظار بدء المزامنة' });
  }

  readConfig() {
    try {
      let configText;
      try {
        configText = fs.readFileSync(this.configPath, 'utf8');
      } catch (localError) {
        if (!localError || localError.code !== 'ENOENT') throw localError;
        configText = fs.readFileSync(path.join(process.resourcesPath || '', 'remote-control.json'), 'utf8');
      }
      const value = JSON.parse(configText);
      const server = new URL(String(value.serverUrl || '').trim());
      const clientToken = String(value.clientToken || '').trim();
      if (server.protocol !== 'https:' || server.username || server.password || server.search || server.hash) {
        throw new Error('رابط خادم المالك يجب أن يكون HTTPS صحيحًا');
      }
      if (clientToken.length < 32 || clientToken.length > 200) {
        throw new Error('رمز ربط برنامج المالك غير صالح');
      }
      return { serverUrl: server.origin, clientToken };
    } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      throw error;
    }
  }

  setting(key, fallback = '0') {
    const row = this.sqlite.prepare('SELECT value FROM settings WHERE key=?').get(key);
    return row ? String(row.value) : fallback;
  }

  setSetting(key, value) {
    this.sqlite.prepare(
      'INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ' +
      'ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at'
    ).run(key, String(value), new Date().toISOString());
  }

  managerRecords() {
    const rows = this.sqlite.prepare(
      'SELECT id, name, code, password_hash, role, active, deleted_at FROM users WHERE deleted_at IS NULL'
    ).all();
    const permissionRows = this.sqlite.prepare(
      'SELECT user_id, permission FROM roles_permissions WHERE allowed=1'
    ).all();
    const permissions = new Map();
    for (const row of permissionRows) {
      const key = String(row.user_id);
      if (!permissions.has(key)) permissions.set(key, []);
      permissions.get(key).push(String(row.permission));
    }
    return rows.map(row => ({
      id: String(row.id),
      name: String(row.name || ''),
      code: String(row.code || ''),
      passwordHash: String(row.password_hash || ''),
      role: String(row.role || ''),
      active: Boolean(row.active),
      permissions: permissions.get(String(row.id)) || []
    })).filter(isManagerUser).sort((a, b) => {
      const rank = row => (row.code === '1001' ? 0 : 10) +
        (row.role === 'manager' || row.role === 'مدير' ? 0 : 1);
      return rank(a) - rank(b) || Number(a.id) - Number(b.id);
    });
  }

  getManagerRecord() {
    const records = this.managerRecords();
    const savedId = this.setting('remoteControlManagerUserId', '');
    const record = records.find(item => item.id === savedId) || records[0] || null;
    if (record && record.id !== savedId) this.setSetting('remoteControlManagerUserId', record.id);
    return record;
  }

  getManager() {
    const record = this.getManagerRecord();
    if (!record) throw new Error('لم يتم العثور على حساب المدير المستخدم فعليًا في جدول users');
    const passwordAlgorithm = BCRYPT_HASH.test(record.passwordHash) ? 'bcrypt' : 'plain';
    if (!record.name || !record.code || !record.passwordHash || record.passwordHash.length > 128) {
      throw new Error('حساب المدير في users لا يحتوي الاسم أو الكود أو كلمة مرور صالحة');
    }
    return {
      id: record.id,
      name: record.name.slice(0, 120),
      code: record.code.slice(0, 80),
      role: 'مدير',
      active: record.active,
      passwordAlgorithm,
      passwordHash: record.passwordHash
    };
  }

  getManagerLogs(managerId) {
    const cursor = safeJson(this.setting('remoteControlAuditCursor', ''));
    const rows = this.sqlite.prepare(
      'SELECT id, user_id, action, entity, entity_id, details, created_at ' +
      'FROM audit_log WHERE user_id=? ORDER BY created_at ASC, id ASC'
    ).all(Number(managerId));

    const managerRows = rows.filter(row => MANAGER_LOG_ENTITIES.has(String(row.entity || ''))).map(row => ({
      id: String(row.id),
      createdAt: String(row.created_at || new Date().toISOString()),
      action: String(row.action || 'نشاط مدير'),
      entity: String(row.entity || ''),
      details: row.details ? (safeJson(row.details) ? JSON.stringify(safeJson(row.details)) : String(row.details)) : ''
    }));

    if (!cursor || !cursor.createdAt || !cursor.id) {
      const latest = managerRows[managerRows.length - 1];
      this.setSetting('remoteControlAuditCursor', JSON.stringify({
        createdAt: latest ? latest.createdAt : new Date().toISOString(),
        id: latest ? latest.id : ''
      }));
      return [];
    }

    return managerRows.filter(row =>
      row.createdAt > cursor.createdAt ||
      (row.createdAt === cursor.createdAt && Number(row.id) > Number(cursor.id))
    ).slice(0, MAX_LOG_BATCH).map(row => ({
      id: 'pos-' + row.id,
      type: 'manager-action',
      label: [row.action, row.entity, row.details].filter(Boolean).join(' — ').replace(/[\r\n]+/g, ' ').slice(0, 220),
      actor: 'المدير',
      createdAt: row.createdAt,
      cursor: { createdAt: row.createdAt, id: row.id }
    }));
  }

  async postSync(config, payload) {
    const target = new URL('/api/client/sync', config.serverUrl);
    const response = await request(target.toString(), {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + config.clientToken,
        'content-type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify(payload),
      headersTimeout: 10_000,
      bodyTimeout: 10_000
    });
    const raw = await response.body.text();
    let result;
    try { result = JSON.parse(raw || '{}'); }
    catch (_) { throw new Error('استجابة خادم المالك غير مفهومة'); }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(String(result.error || 'فشل الاتصال بخادم المالك (' + response.statusCode + ')'));
    }
    return result;
  }

  managerStaffRecord(user) {
    const rows = this.sqlite.prepare(
      "SELECT id, data FROM app_records WHERE entity='Staff'"
    ).all().map(row => {
      const data = safeJson(row.data);
      return data ? { id: String(row.id), data } : null;
    }).filter(row => row && (
      row.data.role === 'manager' ||
      row.data.role === 'مدير' ||
      row.data.permissions?.users === true
    ));

    const savedId = this.setting('remoteControlManagerStaffId', '');
    const saved = rows.find(row => row.id === savedId);
    if (saved) return saved;

    const code = String(user.code || '').trim().toLowerCase();
    const name = String(user.name || '').trim().toLowerCase();
    const byCode = rows.filter(row => String(row.data.code || '').trim().toLowerCase() === code);
    const candidates = byCode.length
      ? byCode
      : rows.filter(row => String(row.data.name || '').trim().toLowerCase() === name);

    if (candidates.length !== 1) {
      throw new Error(candidates.length
        ? 'يوجد أكثر من حساب مدير مطابق في شاشة الدخول؛ لم يتم تغيير أي حساب'
        : 'لم يتم العثور على حساب المدير المقابل في شاشة الدخول (Staff)؛ لم يتم اعتماد المزامنة');
    }
    return candidates[0];
  }

  staffPasswordMatches(staff, algorithm, passwordHash) {
    const pinHash = String(staff.pin_hash || '');
    const pin = String(staff.pin || '');
    if (algorithm === 'bcrypt') {
      return pinHash === passwordHash || pin === passwordHash;
    }
    if (BCRYPT_HASH.test(pinHash)) {
      try { return bcrypt.compareSync(passwordHash, pinHash); } catch (_) { return false; }
    }
    if (BCRYPT_HASH.test(pin)) {
      try { return bcrypt.compareSync(passwordHash, pin); } catch (_) { return false; }
    }
    return pin === passwordHash || pinHash === passwordHash;
  }

  applyOwnerManager(manager, serverRevision, currentRevision) {
    if (!manager || serverRevision < currentRevision) return false;

    const current = this.getManagerRecord();
    if (!current) throw new Error('حساب المدير المحلي في users غير موجود؛ لم يتم تطبيق التعديل');

    const passwordAlgorithm = String(manager.passwordAlgorithm || '');
    const passwordHash = String(manager.passwordHash || '');
    const validBcrypt = passwordAlgorithm === 'bcrypt' && BCRYPT_HASH.test(passwordHash);
    const validPlain = passwordAlgorithm === 'plain' && passwordHash.length >= 4 && passwordHash.length <= 128;
    if (!validBcrypt && !validPlain) {
      throw new Error('طريقة كلمة مرور المدير على الخادم لا تطابق نسخة الكاشير هذه');
    }

    const name = String(manager.name || '').trim().slice(0, 120);
    const code = String(manager.code || '').trim().slice(0, 80);
    if (!name || !code) throw new Error('بيانات المدير القادمة من المالك غير مكتملة');

    // The POS login screen authenticates against app_records/Staff, not users.
    // Keep users as the owner-sync source, and mirror its credentials to the
    // matching manager Staff row so the visible login form receives the change.
    const staffRecord = this.managerStaffRecord(current);
    const staffPasswordMatches = this.staffPasswordMatches(staffRecord.data, passwordAlgorithm, passwordHash);
    const sameLocalManager =
      current.name === name &&
      current.code === code &&
      Boolean(current.active) === (manager.active !== false) &&
      current.passwordHash === passwordHash;
    const sameLoginManager =
      String(staffRecord.data.name || '') === name &&
      String(staffRecord.data.code || '') === code &&
      (staffRecord.data.active !== false) === (manager.active !== false) &&
      staffPasswordMatches;

    if (sameLocalManager && sameLoginManager) return false;

    const userConflict = this.sqlite.prepare(
      'SELECT id FROM users WHERE code=? AND id<>? AND deleted_at IS NULL LIMIT 1'
    ).get(code, Number(current.id));
    if (userConflict) throw new Error('كود المدير الجديد مستخدم لحساب آخر في users؛ لم يتم تغيير البيانات');

    const staffRows = this.sqlite.prepare(
      "SELECT id, data FROM app_records WHERE entity='Staff'"
    ).all();
    const staffCodeConflict = staffRows.some(row => {
      if (String(row.id) === staffRecord.id) return false;
      const data = safeJson(row.data);
      return data && String(data.code || '').trim() === code;
    });
    if (staffCodeConflict) throw new Error('كود المدير الجديد مستخدم لحساب آخر في شاشة الدخول؛ لم يتم تغيير البيانات');

    const now = new Date().toISOString();
    const staffData = { ...staffRecord.data, name, code, active: manager.active !== false };
    staffData.pin_hash = validBcrypt ? passwordHash : bcrypt.hashSync(passwordHash, 10);
    delete staffData.pin;

    this.sqlite.transaction(() => {
      this.sqlite.prepare(
        'UPDATE users SET name=?, code=?, active=?, password_hash=?, must_change_password=0, updated_at=? ' +
        'WHERE id=? AND deleted_at IS NULL'
      ).run(name, code, manager.active === false ? 0 : 1, passwordHash, now, Number(current.id));

      const staffUpdate = this.sqlite.prepare(
        "UPDATE app_records SET data=?, updated_date=? WHERE entity='Staff' AND id=?"
      ).run(JSON.stringify(staffData), now, staffRecord.id);
      if (staffUpdate.changes !== 1) throw new Error('تعذر تحديث حساب المدير في شاشة الدخول؛ أُلغيت المزامنة');

      this.sqlite.prepare(
        'INSERT INTO audit_log(user_id,action,entity,entity_id,details,created_at) VALUES(?,?,?,?,?,?)'
      ).run(Number(current.id), 'تعديل المدير من لوحة المالك', 'users', current.id,
        JSON.stringify({ source: 'owner-control', managerRevision: serverRevision, loginRecord: 'Staff' }), now);
      this.setSetting('remoteControlManagerUserId', current.id);
      this.setSetting('remoteControlManagerStaffId', staffRecord.id);
      this.setSetting('remoteControlManagerRevision', serverRevision);
    })();

    return true;
  }

  async sync() {
    if (this.running) return false;
    let config;
    try {
      config = this.readConfig();
      if (!config) {
        this.writeStatus({ status: 'not-configured', message: 'ملف remote-control.json غير موجود في مجلد بيانات البرنامج', attemptedAt: new Date().toISOString() });
        return false;
      }
    } catch (error) {
      this.reportError(error);
      return false;
    }

    this.running = true;
    this.writeStatus({ status: 'syncing', message: 'جاري الاتصال بخادم المالك', attemptedAt: new Date().toISOString() });
    try {
      const manager = this.getManager();
      const localRevision = Math.max(0, Number.parseInt(this.setting('remoteControlManagerRevision'), 10) || 0);
      const logs = this.getManagerLogs(manager.id);
      const result = await this.postSync(config, {
        managerStorageVersion: 1,
        managerRevision: localRevision,
        manager,
        logs
      });

      if (Number(result.managerStorageVersion) !== 1) {
        throw new Error('خدمة المالك تحتاج تحديثًا؛ إصدار تخزين المدير غير متوافق');
      }
      const serverRevision = Math.max(0, Number.parseInt(result.managerRevision, 10) || 0);
      const managerChanged = this.applyOwnerManager(result.manager, serverRevision, localRevision);
      this.setSetting('remoteControlManagerRevision', serverRevision);
      if (managerChanged && this.onManagerUpdated) {
        try { this.onManagerUpdated(manager.id); } catch (error) { this.reportError(error); }
      }

      const accepted = new Set(Array.isArray(result.acceptedLogIds) ? result.acceptedLogIds : []);
      let acceptedCursor = null;
      for (const log of logs) {
        if (!accepted.has(log.id)) break;
        acceptedCursor = log.cursor || null;
      }
      if (acceptedCursor) this.setSetting('remoteControlAuditCursor', JSON.stringify(acceptedCursor));

      this.lastError = '';
      this.writeStatus({
        status: 'connected',
        message: 'تمت المزامنة بنجاح',
        syncedAt: new Date().toISOString(),
        serverTime: result.serverTime || null
      });
      return true;
    } catch (error) {
      this.reportError(error);
      return false;
    } finally {
      this.running = false;
    }
  }

  writeStatus(value) {
    try {
      const temporaryPath = this.statusPath + '.tmp';
      fs.writeFileSync(temporaryPath, JSON.stringify({
        ...value,
        checkedAt: new Date().toISOString()
      }, null, 2), 'utf8');
      fs.renameSync(temporaryPath, this.statusPath);
    } catch (writeError) {
      console.warn('[owner-control] تعذر حفظ تقرير المزامنة: ' + (writeError && writeError.message ? writeError.message : String(writeError)));
    }
  }

  reportError(error) {
    const message = error && error.message ? error.message : String(error);
    this.writeStatus({ status: 'error', message, failedAt: new Date().toISOString() });
    if (message !== this.lastError) {
      console.warn('[owner-control] ' + message);
      this.lastError = message;
    }
  }

  start() {
    if (this.timer) return;
    void this.sync();
    this.timer = setInterval(() => { void this.sync(); }, SYNC_INTERVAL_MS);
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { OwnerControlLink };
