'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { request } = require('undici');

const SYNC_INTERVAL_MS = 60_000;
const MAX_LOG_BATCH = 100;
const BCRYPT_HASH = /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/;

class OwnerControlLink {
  constructor(sqlite, dataDirectory, onManagerUpdated) {
    this.sqlite = sqlite;
    this.onManagerUpdated = typeof onManagerUpdated === 'function' ? onManagerUpdated : null;
    this.configPath = path.join(dataDirectory, 'remote-control.json');
    this.timer = null;
    this.running = false;
    this.lastError = '';
  }

  readConfig() {
    try {
      const value = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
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

  getManager() {
    return this.sqlite.prepare(
      "SELECT id, name, code, active, password_hash AS passwordHash " +
      "FROM users WHERE role='مدير' AND deleted_at IS NULL " +
      "ORDER BY CASE WHEN code='1001' THEN 0 ELSE 1 END, id LIMIT 1"
    ).get();
  }

  getManagerLogs(lastId) {
    const rows = this.sqlite.prepare(
      "SELECT a.id, a.action, a.entity, a.created_at AS createdAt, u.name AS actor " +
      "FROM audit_log a JOIN users u ON u.id=a.user_id " +
      "WHERE a.id>? AND u.role='مدير' ORDER BY a.id ASC LIMIT ?"
    ).all(lastId, MAX_LOG_BATCH);

    return rows.map(row => ({
      id: 'pos-' + row.id,
      type: 'manager-action',
      label: [row.action, row.entity].filter(Boolean).join(' — ').slice(0, 220),
      actor: String(row.actor || 'المدير').slice(0, 80),
      createdAt: String(row.createdAt || new Date().toISOString())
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

    const current = this.sqlite.prepare(
      "SELECT id FROM users WHERE role='مدير' AND deleted_at IS NULL " +
      "ORDER BY CASE WHEN code='1001' THEN 0 ELSE 1 END, id LIMIT 1"
    ).get();
    if (!current) throw new Error('حساب المدير المحلي غير موجود؛ لم يتم تطبيق التعديل');

    const conflict = this.sqlite.prepare(
      'SELECT id FROM users WHERE code=? AND id<>? AND deleted_at IS NULL'
    ).get(String(manager.code || ''), current.id);
    if (conflict) throw new Error('كود المدير الجديد مستخدم لحساب آخر؛ لم يتم تغيير البيانات');

    const name = String(manager.name || '').trim().slice(0, 120);
    const code = String(manager.code || '').trim().slice(0, 20);
    if (!name || !code) throw new Error('بيانات المدير القادمة من المالك غير مكتملة');

    const now = new Date().toISOString();
    this.sqlite.transaction(() => {
      this.sqlite.prepare(
        'UPDATE users SET name=?, code=?, active=?, password_hash=?, must_change_password=0, updated_at=? WHERE id=?'
      ).run(name, code, manager.active === false ? 0 : 1, manager.passwordHash, now, current.id);
      this.setSetting('remoteControlManagerRevision', serverRevision);
    })();
    return true;
  }

  async sync() {
    if (this.running) return false;
    let config;
    try {
      config = this.readConfig();
      if (!config) return false;
    } catch (error) {
      this.reportError(error);
      return false;
    }

    this.running = true;
    try {
      const manager = this.getManager();
      if (!manager) return false;
      if (!BCRYPT_HASH.test(String(manager.passwordHash || ''))) {
        throw new Error('صيغة كلمة مرور المدير المحلية غير مدعومة للمزامنة');
      }

      const localRevision = Math.max(0, Number.parseInt(this.setting('remoteControlManagerRevision'), 10) || 0);
      const lastLogId = Math.max(0, Number.parseInt(this.setting('remoteControlLastAuditId'), 10) || 0);
      const logs = this.getManagerLogs(lastLogId);
      const result = await this.postSync(config, {
        managerRevision: localRevision,
        manager: {
          id: manager.id,
          name: String(manager.name),
          code: String(manager.code),
          role: 'مدير',
          active: Boolean(manager.active),
          passwordAlgorithm: 'bcrypt',
          passwordHash: String(manager.passwordHash)
        },
        logs
      });

      const serverRevision = Math.max(0, Number.parseInt(result.managerRevision, 10) || 0);
      const managerChanged = this.applyOwnerManager(result.manager, serverRevision, localRevision);
      this.setSetting('remoteControlManagerRevision', serverRevision);
      if (managerChanged && this.onManagerUpdated) {
        try { this.onManagerUpdated(manager.id); } catch (error) { this.reportError(error); }
      }

      const accepted = new Set(Array.isArray(result.acceptedLogIds) ? result.acceptedLogIds : []);
      let acceptedMaxId = lastLogId;
      for (const log of logs) {
        if (!accepted.has(log.id)) continue;
        const id = Number.parseInt(log.id.slice(4), 10);
        if (Number.isSafeInteger(id) && id > acceptedMaxId) acceptedMaxId = id;
      }
      if (acceptedMaxId > lastLogId) this.setSetting('remoteControlLastAuditId', acceptedMaxId);

      this.lastError = '';
      return true;
    } catch (error) {
      this.reportError(error);
      return false;
    } finally {
      this.running = false;
    }
  }

  reportError(error) {
    const message = error && error.message ? error.message : String(error);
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
