.pragma library
// Helpers that keep Luau semantics explicit in the JavaScript port.

// Luau: only nil and false are falsy. 0 and "" are truthy.
function truthy(v) { return v !== null && v !== undefined && v !== false; }
// Luau `a or b`
function or_(a, b) { return truthy(a) ? a : b; }
function isNil(v) { return v === null || v === undefined; }
// Luau type(v) == "table"
function isTable(v) { return v !== null && typeof v === "object"; }
function isString(v) { return typeof v === "string"; }
function isNumber(v) { return typeof v === "number" && !isNaN(v); }
function isBool(v) { return typeof v === "boolean"; }
function isInteger(v) { return typeof v === "number" && Number.isInteger(v); }
// Luau next(t) == nil
function isEmpty(t) { return !isTable(t) || Object.keys(t).length === 0; }
// Luau #t for sequences
function len(t) { return Array.isArray(t) ? t.length : (typeof t === "string" ? t.length : 0); }
function copyShallow(t) { return Array.isArray(t) ? t.slice() : Object.assign({}, t); }
function deepCopy(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
// Luau `same` structural equality on JSON-like values.
function same(a, b) {
    if (a === b) return true;
    if (!isTable(a) || !isTable(b)) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
        if (!Object.prototype.hasOwnProperty.call(b, k) || !same(a[k], b[k])) return false;
    }
    return true;
}
// Code-point aware helpers for utf8.* usage.
function codePoints(s) { return Array.from(typeof s === "string" ? s : ""); }
function randomHex(chars) {
    let out = "";
    while (out.length < chars) out += Math.floor(Math.random() * 65536).toString(16).padStart(4, "0");
    return out.slice(0, chars);
}