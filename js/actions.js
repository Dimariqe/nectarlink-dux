.pragma library
.import "env.js" as Env
.import "lua.js" as Lua

// Explicit user actions only. Busy flags and generations prevent overlapping
// attempts; a timeout does not prove the phone did not execute an action.
function create(snapshot, requests, clock, visibility, dependencies) {
    var request = dependencies.request;
    var publish = dependencies.publish;
    var onlineDevice = dependencies.onlineDevice;
    var invalidateKind = dependencies.invalidateKind;
    var readPage = dependencies.readPage;
    var poll = dependencies.poll;
    var pollSessions = dependencies.pollSessions;
    var sessionKinds = dependencies.sessionKinds;

    function validRequestId(id) {
        return typeof id === "string" && id.length === 32 && /^[0-9a-fA-F]+$/.test(id);
    }

    function handlePageAction(command) {
        var action = command.value;
        if (action.confirm !== true || typeof action.request_id !== "string") return;
        var known = {
            sms: true,
            reply: true,
            dial: true,
            photo: true,
            app: true,
            deck: true,
            answer: true,
            decline: true,
            silence: true
        };
        if (typeof action.action !== "string" || !Object.prototype.hasOwnProperty.call(known, action.action)) return;
        // Acknowledge receipt, not success. Keep the opaque ID after completion so
        // the panel also unlocks if it misses the intermediate busy snapshot.
        var receipt = validRequestId(action.request_id) ? action.request_id : false;
        if (receipt && snapshot.pageActionRequestId === receipt) return;
        if (receipt) snapshot.pageActionRequestId = receipt;
        var busy = snapshot.pageActionBusy;
        if (Lua.truthy(busy) || !Lua.truthy(snapshot.extendedApi) || !Lua.truthy(visibility.open)
            || (action.action === "photo" && snapshot.privateMessages === false)
            || (action.action !== "deck" && !Lua.truthy(onlineDevice(command.device)))) {
            if (receipt) {
                Env.noctalia.notifyError("NectarLink", Env.noctalia.tr(Lua.truthy(busy) ? "notifications.action_busy" : "notifications.action_failed"));
                publish();
            }
            return;
        }
        requests.actions.generation += 1;
        var requestGeneration = requests.actions.generation;
        requests.actions.started = clock.ticks;
        snapshot.pageActionBusy = true;
        delete snapshot.pageActionResult;
        publish();
        var body = {
            device: command.device,
            action: action.action,
            request_id: action.request_id,
            confirm: true
        };
        for (var key of ["id", "text", "recipients"]) {
            if (action[key] != null) body[key] = action[key];
        }
        request("/v1/page-action", body, function(ok, status, data) {
            if (requestGeneration !== requests.actions.generation) return;
            snapshot.pageActionBusy = false;
            delete snapshot.pageActionResult;
            // Unconfirmed does not mean unexecuted. Never retry automatically.
            if (!Lua.truthy(ok)) {
                var code = Lua.isTable(data) ? data.error : false;
                if (action.action === "photo" && status === 403 && code === "not_allowed") dependencies.privateDenied();
                var notice = code === "request_limit_restart_required" ? "action_limit"
                    : code === "busy" ? "action_busy"
                    : (code === "uncertain_check_phone" || status === 0 || status === 504) ? "action_timeout"
                    : "action_failed";
                Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications." + notice));
            }
            var kind = {
                sms: "messages",
                reply: "messages",
                dial: "calls",
                answer: "calls",
                decline: "calls",
                silence: "calls"
            }[action.action];
            if (Lua.truthy(kind)) invalidateKind(command.device, kind);
            publish();
            if (Lua.truthy(kind) && Lua.truthy(visibility.activePage) && Lua.truthy(visibility.open)
                && visibility.activePage.device === command.device
                && visibility.activePage.value.page === kind) {
                readPage(visibility.activePage, true, true);
                var threads = kind === "messages" ? visibility.threads : false;
                if (Lua.truthy(threads) && threads.device === command.device) readPage(threads, true, true, "threads");
            }
        });
    }

    function handleSessionCommand(command) {
        // Session commands and background reads have separate generations: an old
        // poll completing cannot acknowledge a newly requested session transition.
        var value = command.value;
        var session = Lua.truthy(snapshot.sessions) ? snapshot.sessions[command.device] : null;
        if (!Lua.truthy(snapshot.extendedApi) || !Lua.truthy(session) || Lua.truthy(snapshot.sessionBusy) || typeof value.on !== "boolean") return;
        var known = false;
        for (var kind of sessionKinds) {
            if (value.kind === kind) known = true;
        }
        if (!known || (value.on && (!Lua.truthy(onlineDevice(command.device)) || !Lua.truthy(session.allowed[value.kind])))) return;
        requests.sessions.commandGeneration += 1;
        var requestGeneration = requests.sessions.commandGeneration;
        requests.sessions.commandStarted = clock.ticks;
        snapshot.sessionBusy = true;
        publish();
        request("/v1/session", { device: command.device, kind: value.kind, on: value.on }, function(ok, status, data) {
            if (requestGeneration !== requests.sessions.commandGeneration) return;
            requests.sessions.generation += 1;
            requests.sessions.pending = false;
            requests.sessions.refreshing = ok;
            if (!Lua.truthy(ok)) {
                snapshot.sessionBusy = false;
                var messages = {
                    another_device: Env.noctalia.tr("notifications.another_device"),
                    nothing_playing: Env.noctalia.tr("notifications.nothing_playing"),
                    unavailable: Env.noctalia.tr("notifications.unavailable"),
                    invalid_json: Env.noctalia.tr("notifications.invalid_json"),
                    invalid_session: Env.noctalia.tr("notifications.invalid_session"),
                    no_device: Env.noctalia.tr("notifications.no_device"),
                    session_failed: Env.noctalia.tr("notifications.session_failed")
                };
                var error = Lua.isTable(data) ? Lua.or_(data.error, "") : "";
                var message = typeof error === "string" && Object.prototype.hasOwnProperty.call(messages, error) ? messages[error] : null;
                Env.noctalia.notifyError("NectarLink", Lua.truthy(message) ? message
                    : status === 0 ? Env.noctalia.tr("notifications.api_unavailable")
                        : Env.noctalia.tr("notifications.session_http", { status: status }));
            }
            publish();
            pollSessions();
        });
    }

    function handleTextInput(command) {
        var session = Lua.truthy(snapshot.sessions) ? snapshot.sessions[command.device] : null;
        // shortcut: counts UTF-16 units; use UTF-8 bytes if the typing cap must match Luau exactly.
        if (!Lua.truthy(snapshot.extendedApi) || Lua.truthy(snapshot.typeBusy)
            || !Lua.truthy(onlineDevice(command.device)) || !Lua.truthy(session)
            || session.keyboard !== "enabled" || command.value.length === 0 || command.value.length > 16384) return;
        requests.typing.generation += 1;
        var requestGeneration = requests.typing.generation;
        requests.typing.started = clock.ticks;
        snapshot.typeBusy = true;
        delete snapshot.typeDeliveryDevice;
        publish();
        request("/v1/type", { device: command.device, text: command.value }, function(ok, _, data) {
            if (requestGeneration !== requests.typing.generation) return;
            snapshot.typeBusy = false;
            // sent confirms transport only. Clear the draft only on acknowledged;
            // the current desktop API reports transport_only.
            if (Lua.truthy(ok) && Lua.isTable(data) && data.acknowledged === true) {
                snapshot.typeSent = Lua.or_(snapshot.typeSent, 0) + 1;
                snapshot.typeSentDevice = command.device;
            } else if (Lua.truthy(ok) && Lua.isTable(data) && data.sent === true) {
                snapshot.typeDeliveryDevice = command.device;
            } else {
                Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.type_failed"));
            }
            publish();
        });
    }

    function handlePhoneToggle(command) {
        // Busy/generation belong to the command; rereading the device confirms
        // actual state rather than assuming the click succeeded.
        var value = command.value;
        if (typeof value.id !== "string") return;
        if (value.id === "ringer") {
            if (value.mode !== "ring" && value.mode !== "vibrate" && value.mode !== "silent") return;
            if (value.on != null) return;
        } else if (typeof value.on !== "boolean" || value.mode != null) {
            return;
        }
        var receipt = validRequestId(value.request_id) ? value.request_id : false;
        if (receipt && snapshot.controlRequestId === receipt) return;
        if (receipt) snapshot.controlRequestId = receipt;
        var allowed = false;
        if (Lua.truthy(onlineDevice(command.device))) {
            for (var device of snapshot.devices) {
                if (device.id === command.device && Lua.truthy(device.controls) && Lua.truthy(device.controls.allowed)) {
                    allowed = device.controls.allowed[value.id] === true;
                }
            }
        }
        var busy = snapshot.controlBusy;
        if (Lua.truthy(busy) || !Lua.truthy(snapshot.extendedApi) || !allowed
            || (value.id === "wifi" && value.on === false && value.confirm_disconnect !== true)) {
            if (receipt) {
                Env.noctalia.notifyError("NectarLink", Env.noctalia.tr(Lua.truthy(busy) ? "notifications.action_busy" : "notifications.toggle_failed"));
                publish();
            }
            return;
        }
        requests.controls.generation += 1;
        requests.controls.refreshing = false;
        var requestGeneration = requests.controls.generation;
        requests.controls.started = clock.ticks;
        snapshot.controlBusy = true;
        publish();
        var body = { device: command.device, id: value.id, confirm_disconnect: value.confirm_disconnect === true };
        if (value.on != null) body.on = value.on;
        if (value.mode != null) body.mode = value.mode;
        request("/v1/phone-toggle", body, function(ok) {
            if (requestGeneration !== requests.controls.generation) return;
            // After acceptance, keep the switches disabled until the fresh read.
            requests.controls.refreshing = ok === true;
            if (!Lua.truthy(ok)) snapshot.controlBusy = false;
            requests.devices.generation += 1;
            requests.devices.pending = false;
            if (!Lua.truthy(ok)) Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.toggle_failed"));
            publish();
            poll();
        });
    }

    function handleCameraCommand(command) {
        if (!Lua.truthy(snapshot.extendedApi) || Lua.truthy(snapshot.cameraBusy)) return;
        requests.camera.generation += 1;
        var requestGeneration = requests.camera.generation;
        requests.camera.started = clock.ticks;
        snapshot.cameraBusy = true;
        publish();
        request("/v1/camera", { device: command.device, mode: "photo" }, function(ok) {
            if (requestGeneration !== requests.camera.generation) return;
            snapshot.cameraBusy = false;
            publish();
            if (!Lua.truthy(ok)) Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.camera_failed"));
        });
    }

    function handleRingCommand(command) {
        if (!Lua.truthy(snapshot.extendedApi) || Lua.truthy(snapshot.ringBusy)) return;
        requests.ring.generation += 1;
        var requestGeneration = requests.ring.generation;
        requests.ring.started = clock.ticks;
        snapshot.ringBusy = true;
        publish();
        request("/v1/ring", { device: command.device, on: command.value === true }, function(ok) {
            if (requestGeneration !== requests.ring.generation) return;
            // Discard reads started before the action, then reread the actual state.
            requests.devices.generation += 1;
            requests.devices.pending = false;
            requests.ring.refreshing = ok;
            if (!Lua.truthy(ok)) {
                snapshot.ringBusy = false;
                Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.ring_failed"));
            }
            publish();
            poll();
        });
    }
    return {
        handlePageAction: handlePageAction,
        handleSessionCommand: handleSessionCommand,
        handleTextInput: handleTextInput,
        handlePhoneToggle: handlePhoneToggle,
        handleCameraCommand: handleCameraCommand,
        handleRingCommand: handleRingCommand
    };
}
