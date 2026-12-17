.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "sharing.js" as Sharing

// Only an explicit Home click starts a transfer. Clipboard contents and
// paths stay in callbacks; neither is written to shared state or a command line.
function create(snapshot, api, clock, limits, publish, launch) {
    var active = null;
    var pickerMs = 60000; // Maximum captured-process timeout in Noctalia 5.2.

    function finish(op, notice) {
        if (active !== op) return;
        active = null;
        snapshot.transferBusy = false;
        publish();
        if (Lua.truthy(notice)) Env.noctalia.notifyError("NectarLink", Env.noctalia.tr(notice));
    }

    function current(op) {
        return !Lua.truthy(op.cancelled) && Env.noctalia.state.get("nl.transferIntent") === op.id
            && snapshot.state === "ready" && op.addressed === snapshot.extendedApi
            && Sharing.recipient(snapshot.devices, op.device, op.addressed) != null;
    }

    function preparing(op) {
        if (active !== op) return false;
        if (current(op)) return true;
        finish(op, "notifications.transfer_cancelled");
        return false;
    }

    function withRecipient(op, proceed) {
        // The picker can outlive a whole polling interval. Check the recipient
        // against Desktop again, not just against the list displayed at click time.
        op.phase = "checking";
        op.started = clock.ticks;
        api.request("/v1/devices", null, function(ok, _, data) {
            if (!preparing(op)) return;
            var addressed = Lua.truthy(ok) && typeof data.api === "number" && data.api >= 2 && data.api % 1 === 0;
            if (!Lua.truthy(ok) || !Lua.isTable(data.devices) || op.addressed !== addressed
                || (data.devicesReady != null && data.devicesReady !== true)
                || !Lua.truthy(Sharing.recipient(data.devices, op.device, op.addressed))) {
                finish(op, "notifications.transfer_cancelled");
                return;
            }
            proceed();
        });
    }

    function submit(op, body) {
        withRecipient(op, function() {
            op.phase = "sending";
            op.started = clock.ticks;
            body.device = op.device;
            api.request("/v1/send", body, function(sent, status, reply, reason) {
                if (active !== op) return;
                if (Lua.truthy(sent) && reply.ok === true) {
                    finish(op);
                    Env.noctalia.notify("NectarLink", Env.noctalia.tr("notifications.transfer_accepted", { name: op.name }));
                } else {
                    var notice = reason === "payload_too_large" ? "notifications.transfer_too_large"
                        : (status === 409 && Lua.truthy(reply) && reply.error === "no_device") ? "notifications.no_device"
                        : "notifications.action_failed";
                    finish(op, notice);
                }
            });
        });
    }

    function pickFiles(op) {
        op.phase = "picker";
        function unavailable() {
            snapshot.filePickerUnavailable = true;
            finish(op, "notifications.picker_unavailable");
        }
        var directory = Env.noctalia.pluginDir();
        if (!Lua.truthy(directory) || directory === "") {
            unavailable();
            return;
        }
        var title = Env.noctalia.tr("home.files_target", { name: op.name });
        var started = Env.noctalia.runAsync(["python3", "-IB", directory + "/pick_files.py", title], function(result) {
            if (!preparing(op)) return;
            if (Lua.truthy(result.timedOut)) {
                finish(op, "notifications.picker_timeout");
                return;
            }
            if (result.exitCode === 10) {
                finish(op);
                return; // User cancelled.
            }
            if (Lua.truthy(result.stdoutTruncated)) {
                finish(op, "notifications.transfer_too_large");
                return;
            }
            if (result.exitCode === 11) {
                finish(op, "notifications.picker_invalid");
                return;
            }
            if (result.exitCode !== 0) {
                unavailable();
                return;
            }
            var paths = api.decode(result.stdout);
            if (!Array.isArray(paths) || paths.length === 0 || Object.keys(paths).length !== paths.length) {
                finish(op, "notifications.picker_invalid");
                return;
            }
            for (var key of Object.keys(paths)) {
                var i = Number(key), path = paths[key];
                if (!Number.isInteger(i) || i < 0 || i >= paths.length || String(i) !== key
                    || typeof path !== "string" || path.slice(0, 1) !== "/" || path.indexOf("\0") !== -1) {
                    finish(op, "notifications.picker_invalid");
                    return;
                }
            }
            submit(op, { paths: paths });
        }, pickerMs);
        if (!Lua.truthy(started) && active === op) unavailable();
    }

    function start(command, files) {
        var value = command.value;
        if (!Lua.isTable(value) || typeof value.addressed !== "boolean"
            || typeof value.request_id !== "string" || value.request_id.length !== 32 || !/^[0-9a-fA-F]+$/.test(value.request_id)
            || snapshot.transferRequestId === value.request_id) return;
        snapshot.transferRequestId = value.request_id;
        var phone = Sharing.recipient(snapshot.devices, command.device, value.addressed);
        if (active !== null || snapshot.state !== "ready" || !Lua.truthy(phone) || value.addressed !== snapshot.extendedApi
            || value.epoch !== Lua.or_(snapshot.cacheEpoch, 0) || Env.noctalia.state.get("nl.transferIntent") !== value.request_id
            || (Lua.truthy(files) && value.action !== "files" && value.action !== "open")
            || (!Lua.truthy(files) && value.action !== "clipboard")) {
            publish();
            return;
        }
        if (value.action === "open") {
            if (Lua.truthy(snapshot.filePickerUnavailable)) launch(null);
            publish();
            return;
        }
        var op = {
            id: value.request_id,
            device: phone.id,
            addressed: value.addressed,
            name: Sharing.name(snapshot.devices, phone),
            started: clock.ticks
        };
        active = op;
        snapshot.transferBusy = true;
        publish();
        if (!op.addressed) {
            withRecipient(op, function() {
                launch(Lua.truthy(files) ? "send-files" : "send-clipboard");
                finish(op);
            });
        } else if (Lua.truthy(files)) {
            pickFiles(op);
        } else {
            api.request("/v1/clipboard", null, function(ok, _, data) {
                if (!preparing(op)) return;
                if (!Lua.truthy(ok) || data.ok !== true || typeof data.text !== "string") {
                    finish(op, "notifications.clipboard_failed");
                } else if (!/\S/.test(data.text)) {
                    finish(op, "notifications.clipboard_empty");
                } else {
                    submit(op, { text: data.text });
                }
            });
        }
    }

    function observe() {
        if (active !== null && active.phase !== "sending" && !current(active)) active.cancelled = true;
    }

    function reset() {
        // An already-open chooser keeps its slot until it exits. Its result can
        // never be forwarded to the new Desktop, even if the same phone is paired.
        if (active !== null && active.phase === "picker") {
            active.cancelled = true;
            snapshot.transferBusy = true;
            snapshot.transferRequestId = active.id;
            return false;
        }
        var uncertain = active !== null && active.phase === "sending";
        active = null;
        return uncertain;
    }

    function expire() {
        if (active === null) return;
        var picker = active.phase === "picker";
        var ticks = picker ? Math.ceil(pickerMs / limits.updateIntervalMs) + 2 : limits.timeoutTicks;
        if (clock.ticks - active.started >= ticks) {
            finish(active, picker ? "notifications.picker_timeout"
                : active.phase === "sending" ? "notifications.action_timeout" : "notifications.transfer_cancelled");
        }
    }

    return { start: start, observe: observe, reset: reset, expire: expire };
}
