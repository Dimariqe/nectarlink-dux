.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "cacheSize.js" as CacheSize
.import "access.js" as Access

// Presentation memory avoids a blank frame before the service responds.
// service/pages.luau still owns freshness, TTL, HTTP, auth and single-flight.
var navigationFields = [
    "offset", "cursors", "before", "beforeId", "thread",
    "threadList", // Replaced as a unit; the thread-list pager never mutates a saved value.
    "album", "search", "searchDraft", "recipient"
];

function store(maxEntries, maxBytes) {
    let entries = {}, clock = 0, bytes = 0;
    function get(key) {
        const entry = entries[key];
        if (Lua.truthy(entry)) {
            clock++;
            entry.used = clock;
            return entry.value;
        }
        return null;
    }
    function put(key, value, pin) {
        const weight = CacheSize.size(value, maxBytes);
        if (Lua.truthy(entries[key])) {
            bytes -= entries[key].weight;
            delete entries[key];
        }
        if (weight > maxBytes) return;
        if (Lua.truthy(pin)) {
            for (const id of Object.keys(entries)) {
                const entry = entries[id];
                if (entry.pin === pin) delete entry.pin;
            }
        }
        clock++;
        entries[key] = {value: value, weight: weight, used: clock};
        if (pin != null) entries[key].pin = pin;
        bytes += weight;
        while (true) {
            let count = 0, oldest = null, stamp = Infinity, rank = Infinity;
            for (const id of Object.keys(entries)) {
                const entry = entries[id];
                count++;
                const priority = Lua.truthy(entry.pin) ? 1 : 0;
                if (priority < rank || (priority === rank && entry.used < stamp)) {
                    oldest = id; stamp = entry.used; rank = priority;
                }
            }
            if (count <= maxEntries && bytes <= maxBytes) break;
            bytes -= entries[oldest].weight;
            delete entries[oldest];
        }
    }
    function discard(test) {
        for (const key of Object.keys(entries)) {
            const entry = entries[key];
            if (Lua.truthy(test(entry.value))) {
                delete entries[key];
                bytes -= entry.weight;
            }
        }
    }
    function scrub(replace) {
        const changes = {};
        for (const key of Object.keys(entries)) {
            const updated = replace(entries[key].value);
            if (Lua.truthy(updated)) changes[key] = updated;
        }
        for (const key of Object.keys(changes)) put(key, changes[key]);
    }
    return {get: get, put: put, discard: discard, scrub: scrub};
}

function create(model) {
    let views = store(24, 4 * 1024 * 1024);
    let navigation = store(32, 256 * 1024);
    function navigationKey(device, page) { return String(device.length) + ":" + device + page; }
    function save(device, page) {
        if (!Lua.truthy(device)) return;
        const value = {device: device, kind: page};
        for (const field of navigationFields) {
            if (model[field] != null) value[field] = model[field];
        }
        // cursors mutate in place; saved history must not share the same table.
        value.cursors = [];
        for (const key of Object.keys(model.cursors)) value.cursors[key] = model.cursors[key];
        navigation.put(navigationKey(device, page), value);
    }
    function restore(device, page) {
        const value = Lua.truthy(device) ? navigation.get(navigationKey(device, page)) : null;
        if (!Lua.truthy(value)) return;
        for (const field of navigationFields) model[field] = value[field] == null ? null : value[field];
        model.cursors = [];
        for (const key of Object.keys(value.cursors)) model.cursors[key] = value.cursors[key];
    }
    function remember(view, expectedKey) {
        // Accept only the exact request, never another page or a late response.
        if (Lua.truthy(view) && view.key === Lua.or_(expectedKey, model.pageKey)
                && view.status === "ready" && !Lua.truthy(view.partial) && Lua.isTable(view.data)) {
            const device = Lua.or_(view.device, model.pageDevice), kind = Lua.or_(view.kind, model.page);
            views.put(view.key, {
                key: view.key, status: "ready", data: view.data, device: device, kind: kind,
                thread: Lua.or_(view.thread, kind === "messages" && Lua.truthy(model.thread) ? Lua.or_(model.thread.id, "") : "")
            }, kind === "photos" ? device : null);
        }
    }
    function resolve(key, incoming) {
        if (Lua.truthy(incoming) && incoming.key === key && incoming.status === "ready" && Lua.isTable(incoming.data))
            return incoming;
        const saved = views.get(key);
        if (Lua.truthy(saved)) {
            // Do not claim the snapshot is fresh. A background read failure must
            // not destroy the last successful result either.
            const result = {
                key: key, status: "ready", data: saved.data, device: saved.device,
                kind: saved.kind, thread: saved.thread, stale: true,
                refreshing: !Lua.truthy(incoming) || incoming.key !== key || incoming.status === "loading",
                refreshFailed: Lua.truthy(incoming) && incoming.key === key && incoming.status !== "loading"
            };
            if (Lua.truthy(incoming) && incoming.key === key && Lua.truthy(incoming.error)) result.error = incoming.error;
            return result;
        }
        return Lua.truthy(incoming) && incoming.key === key ? incoming : null;
    }
    function discard(test) { views.discard(test); navigation.discard(test); }
    function clear() {
        views = store(24, 4 * 1024 * 1024);
        navigation = store(32, 256 * 1024);
        model.pageView = null;
    }
    function revokeSms(affected) {
        views.discard(function(v) {
            return v.kind === "messages" && Lua.truthy(affected(v.device)) && Access.smsThread(v.thread);
        });
        views.scrub(function(v) {
            if (v.kind === "messages" && Lua.truthy(affected(v.device)) && v.thread === "") {
                const data = Access.withoutSms(v.data);
                if (data !== v.data)
                    return {key: v.key, status: v.status, data: data, device: v.device, kind: v.kind, thread: ""};
            }
            return null;
        });
        navigation.discard(function(v) {
            return v.kind === "messages" && Lua.truthy(affected(v.device)) && Lua.truthy(v.thread)
                && (v.thread.kind === "sms" || Access.smsThread(v.thread.id));
        });
    }
    function revokeChats(policy, previousInstance) {
        views.discard(function(v) {
            return v.kind === "messages" && Access.chatThread(v.thread)
                && !Access.allowsScope(policy, v.data.appScope, previousInstance);
        });
        views.scrub(function(v) {
            if (v.kind === "messages" && v.thread === "") {
                const data = Access.withoutHiddenChats(v.data, policy, previousInstance);
                if (data !== v.data)
                    return {key: v.key, status: v.status, data: data, device: v.device, kind: v.kind, thread: ""};
            }
            return null;
        });
        navigation.scrub(function(v) {
            if (v.kind === "messages" && Lua.truthy(v.thread) && Access.chatThread(v.thread.id)
                    && !Access.allowsScope(policy, v.thread.appScope, previousInstance)) {
                const next = {};
                for (const field of Object.keys(v)) next[field] = v[field];
                delete next.thread; delete next.before; delete next.beforeId;
                next.offset = 0; next.cursors = [];
                return next;
            }
            return null;
        });
    }
    return {
        save: save, restore: restore, remember: remember, resolve: resolve, clear: clear, discard: discard,
        revokeSms: revokeSms, revokeChats: revokeChats, saved: function(key) { return views.get(key); }
    };
}
