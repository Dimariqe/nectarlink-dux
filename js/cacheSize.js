.pragma library
.import "env.js" as Env
.import "lua.js" as Lua

// Conservative retained-data estimate, not a measurement of Luau VM memory.
// Includes strings and table overhead; stops traversing when the budget is exceeded.
function size(value, limit) {
    var bytes = 0;
    var seen = new Set();
    function visit(item, depth) {
        if (bytes > limit) return;
        if (depth > 64) {
            bytes = limit + 1;
            return;
        }
        if (typeof item === "string") {
            // shortcut: counts UTF-16 units; use UTF-8 bytes if byte-exact cache budgeting is needed.
            bytes += item.length + 32;
        } else if (Lua.isTable(item)) {
            if (seen.has(item)) return;
            seen.add(item);
            bytes += 64;
            for (var key of Object.keys(item)) {
                visit(Array.isArray(item) ? Number(key) + 1 : key, depth + 1);
                visit(item[key], depth + 1);
                if (bytes > limit) break;
            }
        } else {
            bytes += 16;
        }
    }
    visit(value, 0);
    return bytes;
}
