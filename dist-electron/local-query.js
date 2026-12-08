"use strict";
/**
 * Mongo-style query matching, sorting and projection for the local entity store.
 * Implements the subset of operators the POS front end sends to its backend.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.matches = matches;
exports.sortDocs = sortDocs;
exports.project = project;
exports.applyUpdate = applyUpdate;
function getPath(doc, path) {
    let value = doc;
    for (const part of path.split('.')) {
        if (value === null || value === undefined)
            return undefined;
        if (Array.isArray(value) && !/^\d+$/.test(part))
            return value.map((item) => getPath(item, part)).flat();
        value = value[part];
    }
    return value;
}
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}
function looseEquals(a, b) {
    if (a === b)
        return true;
    if (a === undefined || a === null)
        return b === null || b === undefined;
    if (typeof a === 'number' && typeof b === 'string')
        return String(a) === b;
    if (typeof a === 'string' && typeof b === 'number')
        return a === String(b);
    if (typeof a === 'object' && typeof b === 'object')
        return JSON.stringify(a) === JSON.stringify(b);
    return false;
}
function compare(a, b) {
    if (a === b)
        return 0;
    if (a === undefined || a === null)
        return -1;
    if (b === undefined || b === null)
        return 1;
    if (typeof a === 'number' && typeof b === 'number')
        return a - b;
    if (typeof a === 'boolean' && typeof b === 'boolean')
        return Number(a) - Number(b);
    return String(a).localeCompare(String(b));
}
function valueMatches(fieldValue, condition) {
    // Arrays match if any element matches (Mongo semantics), or the whole array equals.
    if (Array.isArray(fieldValue) && !(isPlainObject(condition) && Object.keys(condition).some((k) => k.startsWith('$')))) {
        if (Array.isArray(condition))
            return looseEquals(fieldValue, condition);
        return fieldValue.some((item) => valueMatches(item, condition)) || looseEquals(fieldValue, condition);
    }
    if (isPlainObject(condition) && Object.keys(condition).some((k) => k.startsWith('$'))) {
        return Object.entries(condition).every(([op, arg]) => {
            const values = Array.isArray(fieldValue) ? fieldValue : [fieldValue];
            switch (op) {
                case '$eq': return valueMatches(fieldValue, arg);
                case '$ne': return !valueMatches(fieldValue, arg);
                case '$in': return Array.isArray(arg) && values.some((v) => arg.some((a) => looseEquals(v, a)));
                case '$nin': return !Array.isArray(arg) || !values.some((v) => arg.some((a) => looseEquals(v, a)));
                case '$gt': return values.some((v) => v !== undefined && v !== null && compare(v, arg) > 0);
                case '$gte': return values.some((v) => v !== undefined && v !== null && compare(v, arg) >= 0);
                case '$lt': return values.some((v) => v !== undefined && v !== null && compare(v, arg) < 0);
                case '$lte': return values.some((v) => v !== undefined && v !== null && compare(v, arg) <= 0);
                case '$exists': return arg ? fieldValue !== undefined : fieldValue === undefined;
                case '$regex': {
                    const flags = typeof condition.$options === 'string' ? String(condition.$options) : '';
                    let re;
                    try {
                        re = new RegExp(String(arg), flags);
                    }
                    catch {
                        return false;
                    }
                    return values.some((v) => typeof v === 'string' && re.test(v));
                }
                case '$options': return true;
                case '$size': return Array.isArray(fieldValue) && fieldValue.length === arg;
                case '$all': return Array.isArray(arg) && Array.isArray(fieldValue) && arg.every((a) => fieldValue.some((v) => looseEquals(v, a)));
                case '$elemMatch': return Array.isArray(fieldValue) && fieldValue.some((item) => matches(item, arg));
                case '$not': return !valueMatches(fieldValue, arg);
                default: return false;
            }
        });
    }
    return looseEquals(fieldValue, condition);
}
function matches(doc, query) {
    if (!query)
        return true;
    return Object.entries(query).every(([key, condition]) => {
        if (key === '$or')
            return Array.isArray(condition) && condition.some((q) => matches(doc, q));
        if (key === '$and')
            return Array.isArray(condition) && condition.every((q) => matches(doc, q));
        if (key === '$nor')
            return Array.isArray(condition) && !condition.some((q) => matches(doc, q));
        return valueMatches(getPath(doc, key), condition);
    });
}
/** sort: "field", "-field", or comma separated list of those. */
function sortDocs(docs, sort) {
    if (!sort)
        return docs;
    const keys = String(sort).split(',').map((s) => s.trim()).filter(Boolean).map((s) => (s.startsWith('-') ? { field: s.slice(1), dir: -1 } : { field: s.replace(/^\+/, ''), dir: 1 }));
    return [...docs].sort((a, b) => {
        for (const { field, dir } of keys) {
            const result = compare(getPath(a, field), getPath(b, field));
            if (result !== 0)
                return result * dir;
        }
        return 0;
    });
}
function project(doc, fields) {
    if (!fields || (Array.isArray(fields) && fields.length === 0))
        return doc;
    const list = (Array.isArray(fields) ? fields : String(fields).split(',')).map((f) => f.trim()).filter(Boolean);
    const out = { id: doc.id };
    for (const field of list)
        if (field in doc)
            out[field] = doc[field];
    return out;
}
/** Applies a Mongo-style update ($set/$unset/$inc/$push) or a plain partial object. */
function applyUpdate(doc, update) {
    const hasOperators = Object.keys(update).some((k) => k.startsWith('$'));
    if (!hasOperators)
        return { ...doc, ...update };
    const next = { ...doc };
    for (const [op, args] of Object.entries(update)) {
        if (!isPlainObject(args))
            continue;
        for (const [field, value] of Object.entries(args)) {
            if (op === '$set')
                next[field] = value;
            else if (op === '$unset')
                delete next[field];
            else if (op === '$inc')
                next[field] = (Number(next[field]) || 0) + Number(value);
            else if (op === '$push')
                next[field] = [...(Array.isArray(next[field]) ? next[field] : []), value];
            else if (op === '$pull')
                next[field] = (Array.isArray(next[field]) ? next[field] : []).filter((item) => !looseEquals(item, value));
        }
    }
    return next;
}
