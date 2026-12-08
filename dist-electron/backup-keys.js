"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BackupKeys = void 0;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
/**
 * Passwords of the automatic backups, newest first. They live in a file NEXT TO the database, not inside
 * it, so the copies can still be opened when the database itself is lost or replaced by a restore.
 * Older keys are kept so older automatic copies stay restorable on this machine.
 */
class BackupKeys {
    file;
    protector;
    constructor(file, protector) {
        this.file = file;
        this.protector = protector;
    }
    stored() {
        try {
            const list = JSON.parse((0, node_fs_1.readFileSync)(this.file, 'utf8'));
            return Array.isArray(list) ? list.filter((k) => k && typeof k.key === 'string') : [];
        }
        catch {
            return [];
        }
    }
    open(stored) {
        try {
            return { password: this.protector.decryptString(Buffer.from(stored.key, 'base64')), custom: Boolean(stored.custom) };
        }
        catch {
            return null;
        }
    }
    add(password, custom) {
        const entry = { key: this.protector.encryptString(password).toString('base64'), custom };
        (0, node_fs_1.writeFileSync)(`${this.file}.part`, JSON.stringify([entry, ...this.stored()]));
        (0, node_fs_1.renameSync)(`${this.file}.part`, this.file);
    }
    all() {
        if (!this.protector.isEncryptionAvailable())
            return [];
        return this.stored().flatMap((k) => this.open(k) ?? []);
    }
    /** The key new automatic copies use. `legacy` is the key older versions kept inside the database. */
    current(legacy) {
        if (!this.protector.isEncryptionAvailable())
            return null;
        const existing = this.all()[0];
        if (existing)
            return existing;
        const old = legacy ? this.open({ key: legacy, custom: false }) : null;
        this.add(old?.password ?? (0, node_crypto_1.randomBytes)(32).toString('base64url'), false);
        return this.all()[0] ?? null;
    }
    setCustom(password) {
        if (!this.protector.isEncryptionAvailable())
            throw new Error('التشفير المحمي من Windows غير متاح');
        this.add(password, true);
    }
}
exports.BackupKeys = BackupKeys;
