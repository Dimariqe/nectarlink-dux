.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "access.js" as Access

// Warm only the first screen of a few read-only sections for the selected phone.
var kinds = ["messages", "photos", "apps"];

function create(pages, snapshot, visibility, online, geometry) {
    var records = Object.create(null), epoch = null, stableDevice = null, stableSince = null;

    function record(device) {
        if (epoch !== snapshot.cacheEpoch && !(epoch == null && snapshot.cacheEpoch == null)) {
            records = Object.create(null);
            epoch = snapshot.cacheEpoch == null ? null : snapshot.cacheEpoch;
            stableDevice = null;
            stableSince = null;
        }
        if (!Lua.truthy(records[device])) records[device] = {};
        return records[device];
    }

    function update() {
        if (!Lua.truthy(snapshot.pageCacheV2) || snapshot.state !== "ready") {
            stableDevice = null;
            stableSince = null;
            return;
        }
        var device = null, appWindowsAllowed = null;
        for (var phone of snapshot.devices) {
            if (phone.id === visibility.device) {
                device = phone.id;
                appWindowsAllowed = phone.appWindowsAllowed;
                break;
            }
            if (!Lua.truthy(device) && Lua.truthy(phone.online)) {
                device = phone.id;
                appWindowsAllowed = phone.appWindowsAllowed;
            }
        }
        if (!Lua.truthy(device) || !Lua.truthy(online(device))) {
            stableDevice = null;
            stableSince = null;
            return;
        }
        var state = record(device), now = pages.time();
        if (stableDevice !== device) {
            stableDevice = device;
            stableSince = now;
        }
        if (Lua.truthy(visibility.open) || Lua.truthy(pages.hasJob()) || now - stableSince < 10000) return;

        for (var kind of kinds) {
            var denied = Lua.truthy(snapshot.deniedPages) ? snapshot.deniedPages[kind + ":" + device] : null;
            if (!Lua.truthy(state[kind]) && !Lua.truthy(denied) && (kind !== "apps" || appWindowsAllowed !== false)
                && (!Access.privatePage(kind) || snapshot.privateMessages === true)) {
                var limit = Lua.or_(kind === "apps" ? geometry.appsLayout().limit : null,
                    kind === "messages" ? Lua.or_(geometry.page.limits.messages, null) : null);
                var value = { page: kind, key: "warm:" + kind };
                if (limit != null) value.limit = limit;
                var cmd = { device: device, value: value };
                // A visit can already have filled this slot. An expired or evicted
                // entry (or a failed attempt) is not a reason to start another queue.
                state[kind] = true;
                if (!Lua.truthy(pages.hasCachedPage(cmd))) {
                    pages.read(cmd, true, false, "warm");
                    return;
                }
            }
        }
    }

    return {
        update: update,
        forget: function(device) { delete records[device]; },
        rearm: function(kind, device) {
            for (var id of Object.keys(records)) {
                if (!Lua.truthy(device) || id === device) delete records[id][kind];
            }
        }
    };
}
