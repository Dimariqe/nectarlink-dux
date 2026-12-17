.pragma library
.import "env.js" as Env
.import "lua.js" as Lua

function privatePage(page) {
    return page === "messages" || page === "calls" || page === "photos";
}

function chatThread(thread) {
    return typeof thread === "string" && thread.slice(0, 5) === "chat:";
}

function smsThread(thread) {
    return typeof thread === "string" && thread !== "" && !chatThread(thread);
}

function scopeId(value) {
    return typeof value === "string" && value.length === 64 && /^[0-9a-f]+$/.test(value);
}

// The wire list contains opaque IDs, not names of hidden apps.
function policy(raw) {
    if (!Lua.isTable(raw) || !scopeId(raw.instance)
        || typeof raw.revision !== "string" || raw.revision.length > 20 || !/^\d+$/.test(raw.revision)
        || !Array.isArray(raw.hidden)) return null;
    var hidden = {};
    var count = 0;
    for (var key of Object.keys(raw.hidden)) {
        var i = Number(key), scope = raw.hidden[key];
        if (!Number.isInteger(i) || i < 0 || i >= raw.hidden.length || String(i) !== key || !scopeId(scope)) return null;
        count += 1;
        hidden[scope] = true;
    }
    if (count !== raw.hidden.length) return null;
    return { instance: raw.instance, revision: raw.revision, hidden: hidden };
}

function policyChanged(previous, current) {
    return current != null && (!Lua.truthy(previous) || previous.instance !== current.instance || previous.revision !== current.revision);
}

function allowsScope(policy, scope, previousInstance) {
    return !Lua.truthy(policy) || (!Lua.truthy(previousInstance) && scopeId(scope) && !Lua.truthy(policy.hidden[scope]));
}

// Share unchanged lists and rows; allocate a projection only on removal.
function filterRows(data, keep) {
    if (!Lua.isTable(data) || !Lua.isTable(data.items)) return data;
    var items = null;
    for (var index = 0; index < Lua.len(data.items); index++) {
        var row = data.items[index];
        if (Lua.isTable(row) && Lua.truthy(keep(row))) {
            if (items !== null) items.push(row);
        } else if (items === null) {
            items = data.items.slice(0, index);
        }
    }
    if (items === null) return data;
    var result = Object.assign({}, data);
    result.items = items;
    return result;
}

function withoutHiddenChats(data, policy, previousInstance) {
    if (!Lua.truthy(policy)) return data;
    return filterRows(data, function(row) {
        return (row.kind !== "chat" && !chatThread(row.id))
            || allowsScope(policy, row.appScope, previousInstance);
    });
}

// Conversation lists mix two independently permitted sources. History
// responses have no row kind; always classify those by their thread ID.
function keepNonSms(row) {
    return row.kind !== "sms" && !(row.kind == null && smsThread(row.id));
}

function withoutSms(data) {
    return filterRows(data, keepNonSms);
}
