'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { request } = require('undici');

const SYNC_INTERVAL_MS = 60_000;
const MAX_LOG_BATCH = 100;
const BCRYPT_HASH = /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/;
const MANAGER_LOG_ENTITIES = new Set([
  'Staff', 'Product', 'Category', 'Combo', 'Order', 'AppSettings',
  'Shift', 'Discount', 'RawMaterial', 'RawMaterialPurchase',
  'PaymentMethod', 'Restaurant'
]);

function isManagerStaff(staff) {
  return !!staff && (
    staff.role === 'manager' ||
    staff.role === 'مدير' ||
    !!(staff.permissions && staff.permissions.users === true)
  );
}

function safeJson(value) {
  try { return JSON.parse(value); } catch (_) { return null; }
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
        const packagedPath = path.join(process.resourcesPath || '', 'remote-control.json');
        configText = fs.readFileSync(packagedPath, 'utf8');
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
      "SELECT id, data, created_date FROM app_records WHERE entity='Staff'"
    ).all();

    return rows.map(row => ({
      id: String(row.id),
      createdAt: String(row.created_date || ''),
      data: safeJson(row.data)
    })).filter(row => row.data && isManagerStaff(row.data)).sort((a, b) => {
      const rank = row => (String(row.data.code || '') === '1001' ? 0 : 10) +
        (row.data.role === 'manager' || row.data.role === 'مدير' ? 0 : 1);
      return rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt);
    });
  }

  getManagerRecord() {
    const records = this.managerRecords();
    const savedId = this.setting('remoteControlManagerStaffId', '');
    const record = records.find(item => item.id === savedId) || records[0] || null;
    if (record && record.id !== savedId) this.setSetting('remoteControlManagerStaffId', record.id);
    return record;
  }

  getManager() {
    const record = this.getManagerRecord();
    if (!record) return null;

    const name = String(record.data.name || '').trim().slice(0, 120);
    const code = String(record.data.code || '').trim().slice(0, 20);
    const storedPin = String(record.data.pin || '');
    let passwordHash = String(record.data.pin_hash || '');
    if (!name || !code || (!storedPin && !BCRYPT_HASH.test(passwordHash) && !BCRYPT_HASH.test(storedPin))) {
      throw new Error('سجل المدير في Staff لا يحتوي الاسم أو كود الدخول أو كلمة المرور');
    }

    // Keep the user-facing PIN field separate from its hash so the existing user editor
    // never displays a bcrypt string or accidentally saves a hash as a password.
    if (!BCRYPT_HASH.test(passwordHash)) {
      passwordHash = BCRYPT_HASH.test(storedPin) ? storedPin : bcrypt.hashSync(storedPin, 10);
      const nextData = { ...record.data, pin_hash: passwordHash };
      this.sqlite.prepare(
        "UPDATE app_records SET data=?, updated_date=? WHERE entity='Staff' AND id=?"
      ).run(JSON.stringify(nextData), new Date().toISOString(), record.id);
    }

    return {
      id: record.id,
      name,
      code,
      role: 'مدير',
      active: record.data.active !== false,
      passwordAlgorithm: 'bcrypt',
      passwordHash
    };
  }

  getManagerLogs(managerId) {
    const cursor = safeJson(this.setting('remoteControlAuditCursor', ''));
    const rows = this.sqlite.prepare(
      "SELECT id, data, created_date FROM app_records WHERE entity='AuditLog' ORDER BY created_date ASC, id ASC"
    ).all();

    const managerRows = [];
    for (const row of rows) {
      const data = safeJson(row.data);
      if (!data || String(data.staff_id || '') !== String(managerId)) continue;
      if (data.source === 'owner-control') continue;
      const entity = String(data.entity_type || '');
      if (!MANAGER_LOG_ENTITIES.has(entity)) continue;
      managerRows.push({
        id: String(row.id),
        createdAt: String(row.created_date || new Date().toISOString()),
        data
      });
    }

    // Start monitoring from link time; do not upload the restaurant's old audit history.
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
      (row.createdAt === cursor.createdAt && row.id > cursor.id)
    ).slice(0, MAX_LOG_BATCH).map(row => {
      const action = String(row.data.action || 'نشاط مدير');
      const entity = String(row.data.entity_type || '');
      const details = String(row.data.details || '').replace(/[\r\n]+/g, ' ').slice(0, 100);
      return {
        id: 'pos-' + row.id,
        type: 'manager-action',
        label: [action, entity, details].filter(Boolean).join(' — ').slice(0, 220),
        actor: String(row.data.staff_name || 'المدير').slice(0, 80),
        createdAt: row.createdAt,
        cursor: { createdAt: row.createdAt, id: row.id }
      };
    });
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
    try {
      result = JSON.parse(raw || '{}');
    } catch (_) {
      throw new Error('استجابة خادم المالك غير مفهومة');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(String(result.error || 'فشل الاتصال بخادم المالك (' + response.statusCode + ')'));
    }
    return result;
  }

  applyOwnerManager(manager, serverRevision, currentRevision) {
    if (!manager || serverRevision <= currentRevision) return false;
    if (manager.passwordAlgorithm !== 'bcrypt' || !BCRYPT_HASH.test(String(manager.passwordHash || ''))) {
      throw new Error('طريقة كلمة مرور المدير على الخادم لا تطابق نسخة الكاشير هذه');
    }

    const current = this.getManagerRecord();
    if (!current) throw new Error('حساب المدير المحلي في Staff غير موجود؛ لم يتم تطبيق التعديل');

    const name = String(manager.name || '').trim().slice(0, 120);
    const code = String(manager.code || '').trim().slice(0, 80);
    if (!name || !code) throw new Error('بيانات المدير القادمة من المالك غير مكتملة');

    const staffRows = this.sqlite.prepare(
      "SELECT id, data FROM app_records WHERE entity='Staff'"
    ).all();
    const conflict = staffRows.some(row => {
      if (String(row.id) === current.id) return false;
      const data = safeJson(row.data);
      return data && String(data.code || '').trim().toLowerCase() === code.toLowerCase();
    });
    if (conflict) throw new Error('كود المدير الجديد مستخدم لحساب آخر؛ لم يتم تغيير البيانات');

    const now = new Date().toISOString();
    const updatedData = {
      ...current.data,
      name,
      code,
      active: manager.active === false ? false : true,
      pin: '',
      pin_hash: String(manager.passwordHash)
    };

    this.sqlite.transaction(() => {
      this.sqlite.prepare(
        "UPDATE app_records SET data=?, updated_date=? WHERE entity='Staff' AND id=?"
      ).run(JSON.stringify(updatedData), now, current.id);

      const auditId = crypto.randomBytes(12).toString('hex');
      const auditData = {
        staff_id: current.id,
        staff_name: name,
        action: 'تعديل المدير من لوحة المالك',
        details: 'تم تحديث بيانات حساب المدير',
        entity_type: 'Staff',
        entity_id: current.id,
        source: 'owner-control',
        restaurant_id: String(updatedData.restaurant_id || '')
      };
      this.sqlite.prepare(
        "INSERT INTO app_records(entity,id,data,created_date,updated_date) VALUES ('AuditLog',?,?,?,?)"
      ).run(auditId, JSON.stringify(auditData), now, now);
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
      if (!manager) {
        throw new Error('لم يتم العثور على حساب المدير الفعلي في سجلات Staff');
      }

      const localRevision = Math.max(0, Number.parseInt(this.setting('remoteControlManagerRevision'), 10) || 0);
      const logs = this.getManagerLogs(manager.id);
      const result = await this.postSync(config, {
        managerStorageVersion: 1,
        managerRevision: localRevision,
        manager,
        logs
      });

      if (Number(result.managerStorageVersion) !== 1) {
        throw new Error('خدمة المالك تحتاج تحديثًا لتتوافق مع سجلات Staff الفعلية؛ لم يتم تطبيق أي تعديل وارد على المدير');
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
      if (acceptedCursor) {
        this.setSetting('remoteControlAuditCursor', JSON.stringify(acceptedCursor));
      }

      this.lastError = '';
      this.writeStatus({ status: 'connected', message: 'تمت المزامنة بنجاح', syncedAt: new Date().toISOString(), serverTime: result.serverTime || null });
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
    this.writeStatus({
      status: 'error',
      message,
      failedAt: new Date().toISOString()
    });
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
