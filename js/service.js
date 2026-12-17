.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "access.js" as Access
.import "api.js" as Api
.import "pages.js" as Pages
.import "components.js" as Components
.import "warmup.js" as Warmup
.import "transfers.js" as Transfers
.import "actions.js" as Actions

// Own connection state and read scheduling. Separate modules handle HTTP,
// page caching and explicit actions; credentials never reach the UI.
function create() {
    const limits = { updateIntervalMs: 2000, timeoutTicks: 15, pageCacheLimit: 24, pageRetryTicks: 15 };
    const snapshot = { state: "unconfigured", devices: [] };
    const clock = { ticks: 0 };
    const visibility = { open: false, section: "home" };
    let knownDevices = {};
    let knownAppAccess = {};
    let legacyEmpty = false;
    // Device reads and individual action channels have independent counters.
    const requests = {
        devices: { pending: false, generation: 0 },
        ring: { generation: 0, started: 0, refreshing: false },
        timeline: { pending: false, generation: 0, started: 0 },
        notifications: { pending: false, generation: 0, started: 0 },
        camera: { generation: 0, started: 0 },
        controls: { generation: 0, started: 0, refreshing: false },
        sessions: {
            pending: false,
            refreshing: false,
            generation: 0,
            started: 0,
            commandGeneration: 0,
            commandStarted: 0
        },
        typing: { generation: 0, started: 0 },
        actions: { generation: 0, started: 0 }
    };
    let lastPublished = null;

    function publish() {
        if (Lua.same(snapshot, lastPublished)) return;
        lastPublished = Lua.deepCopy(snapshot);
        Env.noctalia.state.set("nl.snapshot", Env.noctalia.json.encode(snapshot));
    }

    function onlineDevice(id) {
        if (snapshot.state !== "ready") return false;
        for (const d of snapshot.devices) {
            if (d.id === id && Lua.truthy(d.online)) return true;
        }
        return false;
    }

    let pages, transfers;
    function cancelNotifications() {
        requests.notifications.generation += 1;
        requests.notifications.pending = false;
    }

    function privateDenied() {
        // A devices reply already in flight may still report the old permission.
        requests.devices.generation += 1;
        requests.devices.pending = false;
        cancelNotifications();
        snapshot.privateMessages = false;
        delete snapshot.privateReadEpoch;
        delete snapshot.notificationPolicy;
        snapshot.notifications = [];
        snapshot.notificationsState = "offline";
        if (!Lua.truthy(snapshot.messagesDenied)) pages.revokePrivate(true);
    }

    const api = Api.create(function(reason) {
        // Old callbacks will be discarded. Release pending/busy immediately so new
        // reads do not wait for their timeout. Never replay an action.
        let uncertain = Lua.truthy(snapshot.pageActionBusy) || Lua.truthy(snapshot.typeBusy)
            || Lua.truthy(snapshot.sessionBusy) || Lua.truthy(snapshot.controlBusy)
            || Lua.truthy(snapshot.cameraBusy) || Lua.truthy(snapshot.ringBusy);
        for (const key of Object.keys(requests)) {
            const channel = requests[key];
            channel.generation += 1;
            if (channel.pending != null) channel.pending = false;
            if (channel.refreshing != null) channel.refreshing = false;
        }
        requests.sessions.commandGeneration += 1;
        delete visibility.activePage;
        delete visibility.threads;
        delete visibility.warmedHome;
        knownDevices = {};
        knownAppAccess = {};
        legacyEmpty = false;
        // Clear the old projection in place; modules retain the same snapshot table.
        for (const key of Object.keys(snapshot)) delete snapshot[key];
        snapshot.state = reason === "auth_changed" ? "offline" : "unconfigured";
        if (reason != null) snapshot.error = reason;
        snapshot.devices = [];
        if (Lua.truthy(transfers.reset())) uncertain = true;
        pages.reset();
        publish();
        if (uncertain) Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.auth_changed"));
    });
    pages = Pages.create(visibility, clock, snapshot, api, publish, onlineDevice, limits, privateDenied);
    const geometry = Components.layout;
    const warmup = Warmup.create(pages, snapshot, visibility, onlineDevice, geometry);
    const decode = api.decode;
    const credentials = api.credentials;
    const request = api.request;
    const resetPages = pages.reset;
    const invalidateKind = pages.invalidate;
    const readPage = pages.read;
    const sessionKinds = ["pc_audio", "watch", "phone_audio", "screen", "webcam", "keyboard"];

    function homeActive() {
        return Lua.truthy(visibility.open) && visibility.section === "home";
    }

    function pollTimeline(warm) {
        if ((!homeActive() && !Lua.truthy(warm)) || Env.noctalia.getConfig("panel_timeline") === false
            || Lua.truthy(requests.timeline.pending)) return;
        requests.timeline.pending = true;
        requests.timeline.started = clock.ticks;
        requests.timeline.generation += 1;
        const requestGeneration = requests.timeline.generation;
        request("/v1/timeline?limit=20", null, function(ok, _, data) {
            if (requestGeneration !== requests.timeline.generation) return;
            requests.timeline.pending = false;
            snapshot.timelineState = Lua.truthy(ok) && Lua.truthy(data) && Lua.isTable(data.items) ? "ready" : "offline";
            // Publish only display fields; never paths, clipboard details or targets.
            snapshot.timeline = [];
            if (snapshot.timelineState === "ready") {
                for (const item of Array.isArray(data.items) ? data.items : []) {
                    if (Lua.isTable(item) && Lua.isString(item.deviceId)) {
                        const view = { deviceId: item.deviceId };
                        for (const field of ["id", "kind", "title", "direction"]) {
                            if (item[field] != null) view[field] = item[field];
                        }
                        if (Lua.isNumber(item.timestamp)) view.timestamp = item.timestamp;
                        snapshot.timeline.push(view);
                    }
                }
            }
            publish();
        });
    }

    function pollNotifications(warm) {
        if ((!homeActive() && !Lua.truthy(warm)) || snapshot.privateMessages === false
            || Env.noctalia.getConfig("panel_notifications") === false || Lua.truthy(requests.notifications.pending)) return;
        requests.notifications.pending = true;
        requests.notifications.started = clock.ticks;
        requests.notifications.generation += 1;
        const requestGeneration = requests.notifications.generation;
        request("/v1/notifications?limit=100", null, function(ok, status, data) {
            if (requestGeneration !== requests.notifications.generation) return;
            requests.notifications.pending = false;
            if (status === 403 && Lua.isTable(data) && data.error === "not_allowed") {
                privateDenied();
                publish();
                return;
            }
            snapshot.notificationsState = Lua.truthy(ok) && Lua.truthy(data) && Lua.isTable(data.notifications)
                ? "ready" : (status === 404 ? "unsupported" : "offline");
            snapshot.notifications = [];
            if (snapshot.notificationsState === "ready") {
                for (const item of Array.isArray(data.notifications) ? data.notifications : []) {
                    const key = Lua.isTable(item) ? Lua.or_(item.key, item.id) : null;
                    if (Lua.isTable(item) && Lua.isString(item.deviceId) && Lua.isString(key)
                        && Lua.truthy(Access.allowsScope(snapshot.notificationPolicy, item.appScope))) {
                        const view = { deviceId: item.deviceId, key: key };
                        for (const field of ["appName", "appScope", "title", "text"]) {
                            if (item[field] != null) view[field] = item[field];
                        }
                        if (Lua.isNumber(item.timestampMs)) view.timestamp = item.timestampMs;
                        else if (Lua.isNumber(item.timestamp)) view.timestamp = item.timestamp * 1000;
                        snapshot.notifications.push(view);
                    }
                }
            }
            publish();
        });
    }

    function pollSessions(warm) {
        if (!Lua.truthy(snapshot.extendedApi)
            || (!homeActive() && !Lua.truthy(requests.sessions.refreshing) && !Lua.truthy(warm))
            || Lua.truthy(requests.sessions.pending)) return;
        requests.sessions.pending = true;
        requests.sessions.started = clock.ticks;
        requests.sessions.generation += 1;
        const requestGeneration = requests.sessions.generation;
        request("/v1/sessions", null, function(ok, status, data) {
            if (requestGeneration !== requests.sessions.generation) return;
            requests.sessions.pending = false;
            snapshot.sessions = {};
            snapshot.sessionsState = Lua.truthy(ok) && Lua.truthy(data) && Lua.isTable(data.devices)
                ? "ready" : (status === 404 ? "unsupported" : "offline");
            if (snapshot.sessionsState === "ready") {
                for (const device of Array.isArray(data.devices) ? data.devices : []) {
                    if (Lua.isTable(device) && Lua.isString(device.id)) {
                        const view = { allowed: {} };
                        for (const kind of sessionKinds) {
                            view[kind] = Lua.isString(device[kind]) ? device[kind] : "off";
                            view.allowed[kind] = Lua.isTable(device.allowed) && device.allowed[kind] === true;
                        }
                        snapshot.sessions[device.id] = view;
                    }
                }
            }
            if (Lua.truthy(requests.sessions.refreshing)) {
                requests.sessions.refreshing = false;
                snapshot.sessionBusy = false;
            }
            publish();
        });
    }

    function acceptDeviceList(devices) {
        const known = {};
        for (const device of devices) known[device.id] = true;
        for (const id of Object.keys(knownDevices)) {
            if (!Lua.truthy(known[id])) {
                invalidateKind(id);
                delete knownAppAccess[id];
                warmup.forget(id);
                if (Lua.truthy(visibility.activePage) && visibility.activePage.device === id) {
                    delete visibility.activePage;
                    delete visibility.threads;
                }
                snapshot.pageRevocations = Lua.or_(snapshot.pageRevocations, {});
                for (const section of ["messages", "photos", "apps", "calls", "sms"]) {
                    const scope = section + ":" + id;
                    if (Lua.truthy(snapshot.deniedPages)) delete snapshot.deniedPages[scope];
                    delete snapshot.pageRevocations[scope];
                }
                const scope = "device:" + id;
                snapshot.pageRevocations[scope] = Lua.or_(snapshot.pageRevocations[scope], 0) + 1;
                if (Lua.truthy(snapshot.smsDenied)) delete snapshot.smsDenied[id];
            }
        }
        knownDevices = known;
        snapshot.state = "ready";
        delete snapshot.error;
        snapshot.devices = devices;
        for (const device of devices) {
            pages.setSmsAccess(device.id, device.smsAllowed);
            const current = device.appWindowsAllowed, previous = knownAppAccess[device.id];
            if (Lua.isBool(current)) {
                knownAppAccess[device.id] = current;
                const denied = Lua.truthy(snapshot.deniedPages) && Lua.truthy(snapshot.deniedPages["apps:" + device.id]);
                if (current && (previous !== true || denied)) {
                    pages.allowApps(device.id);
                    warmup.rearm("apps", device.id);
                } else if (!current && previous !== false && !denied) {
                    pages.deny(device.id, "apps", "permission");
                }
            }
        }
    }

    function acceptPrivateAccess(data) {
        const previousPrivate = snapshot.privateMessages, previousEpoch = snapshot.privateReadEpoch;
        if (data.privateMessages == null) delete snapshot.privateMessages;
        else snapshot.privateMessages = data.privateMessages;
        if (Lua.truthy(snapshot.extendedApi)) snapshot.privateMessages = data.privateMessages === true;
        if (Lua.isString(data.privateReadEpoch)) snapshot.privateReadEpoch = data.privateReadEpoch;
        else delete snapshot.privateReadEpoch;
        if (snapshot.privateMessages === false) {
            if (previousPrivate !== false || !Lua.truthy(snapshot.messagesDenied)) privateDenied();
            return;
        }
        const policy = Access.policy(data.notificationPolicy);
        const previous = snapshot.notificationPolicy;
        const previousInstance = Lua.truthy(previous) && Lua.truthy(policy) && previous.instance !== policy.instance;
        if (previousInstance || (Lua.truthy(previousEpoch) && Lua.truthy(snapshot.privateReadEpoch)
            && previousEpoch !== snapshot.privateReadEpoch)) {
            // Off and on between polls, or another Desktop process using the same token.
            cancelNotifications();
            snapshot.notifications = [];
            delete snapshot.notificationsState;
            pages.revokePrivate();
        }
        if (previousPrivate === false || previousInstance || previousEpoch !== snapshot.privateReadEpoch) {
            pages.allowPrivate();
            warmup.rearm("messages");
            warmup.rearm("photos");
        }
        if (!Lua.truthy(Access.policyChanged(previous, policy))) return;
        if (policy == null) delete snapshot.notificationPolicy;
        else snapshot.notificationPolicy = policy;
        cancelNotifications();
        const kept = [];
        for (const notice of Lua.or_(snapshot.notifications, [])) {
            if (Lua.truthy(Access.allowsScope(policy, notice.appScope, previousInstance))) kept.push(notice);
        }
        snapshot.notifications = kept;
        pages.setNotificationPolicy(policy, previousInstance);
    }

    function poll() {
        if (Lua.truthy(requests.devices.pending)) return;
        const [config, credentialError] = credentials();
        if (!Lua.truthy(config)) {
            resetPages();
            snapshot.state = "unconfigured";
            if (credentialError == null) delete snapshot.error;
            else snapshot.error = credentialError;
            snapshot.devices = [];
            snapshot.timeline = [];
            delete snapshot.timelineState;
            requests.timeline.generation += 1;
            requests.timeline.pending = false;
            snapshot.notifications = [];
            requests.notifications.generation += 1;
            requests.notifications.pending = false;
            snapshot.sessions = {};
            snapshot.sessionsState = "offline";
            requests.sessions.generation += 1;
            requests.sessions.pending = false;
            publish();
            return;
        }
        requests.devices.pending = true;
        requests.devices.generation += 1;
        const requestGeneration = requests.devices.generation;
        request("/v1/devices", null, function(ok, status, data, reason) {
            if (requestGeneration !== requests.devices.generation) return;
            requests.devices.pending = false;
            let valid = Lua.truthy(ok) && Lua.isTable(data) && Array.isArray(data.devices)
                && (data.devicesReady == null || Lua.isBool(data.devicesReady));
            if (valid) {
                for (const device of data.devices) {
                    if (!Lua.isTable(device) || !Lua.isString(device.id)
                        || (device.appWindowsAllowed != null && !Lua.isBool(device.appWindowsAllowed))
                        || (device.battery != null && !Lua.isTable(device.battery))) {
                        valid = false;
                        break;
                    }
                }
            }
            if (valid) {
                const waitForDevices = data.devicesReady === false
                    || (data.devicesReady == null && !Lua.isEmpty(knownDevices) && data.devices.length === 0 && !legacyEmpty);
                legacyEmpty = data.devicesReady == null && data.devices.length === 0;
                const extended = Lua.isInteger(data.api) && data.api >= 2;
                if (snapshot.extendedApi != null && snapshot.extendedApi !== extended) {
                    resetPages();
                    cancelNotifications();
                    snapshot.notifications = [];
                    delete snapshot.notificationsState;
                    delete snapshot.privateReadEpoch;
                    delete snapshot.notificationPolicy;
                    requests.sessions.generation += 1;
                    requests.sessions.pending = false;
                    requests.sessions.refreshing = false;
                    snapshot.sessions = {};
                    delete snapshot.sessionsState;
                    snapshot.sessionBusy = false;
                }
                snapshot.extendedApi = extended;
                snapshot.localMessageThreads = extended && data.localMessageThreads === true;
                snapshot.pageCacheV2 = extended && data.pageCacheV2 === true;
                acceptPrivateAccess(data);
                if (waitForDevices) {
                    snapshot.state = "offline";
                    delete snapshot.error;
                    snapshot.devices = [];
                } else acceptDeviceList(data.devices);
            } else {
                legacyEmpty = false;
                snapshot.state = status === 401 ? "unauthorized" : "offline";
                snapshot.error = Lua.or_(reason, Lua.truthy(ok) ? "invalid_response" : "api_unavailable");
                if (status === 401) resetPages();
                snapshot.devices = [];
                snapshot.timeline = [];
                snapshot.timelineState = "offline";
                requests.timeline.generation += 1;
                requests.timeline.pending = false;
                snapshot.notifications = [];
                snapshot.notificationsState = "offline";
                requests.notifications.generation += 1;
                requests.notifications.pending = false;
                snapshot.sessions = {};
                snapshot.sessionsState = "offline";
                requests.sessions.generation += 1;
                requests.sessions.pending = false;
            }
            if (Lua.truthy(requests.ring.refreshing)) {
                requests.ring.refreshing = false;
                snapshot.ringBusy = false;
            }
            if (Lua.truthy(requests.controls.refreshing)) {
                requests.controls.refreshing = false;
                snapshot.controlBusy = false;
            }
            transfers.observe();
            publish();
        }, config);
    }

    function launch(task) {
        let executable = Env.noctalia.getConfig("executable");
        if (!Lua.truthy(executable) || executable === "") executable = "nectarlink-desktop";
        if (executable !== "nectarlink-desktop" && executable.slice(0, 1) !== "/") {
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.absolute_path"));
            return;
        }
        const command = [executable];
        if (Lua.truthy(task)) {
            command.push("--task");
            command.push(task);
        }
        // Without a callback Noctalia detaches the process. Direct argv avoids shell
        // parsing and the captured-process timeout; no Python helper is required.
        if (!Lua.truthy(Env.noctalia.runAsync(command))) {
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.launch_failed"));
        }
    }
    transfers = Transfers.create(snapshot, api, clock, limits, publish, launch);
    const commandHandlers = Actions.create(snapshot, requests, clock, visibility, {
        request: request,
        publish: publish,
        onlineDevice: onlineDevice,
        invalidateKind: invalidateKind,
        readPage: readPage,
        poll: poll,
        pollSessions: pollSessions,
        sessionKinds: sessionKinds,
        privateDenied: privateDenied
    });
    const handlePageAction = commandHandlers.handlePageAction;
    const handleSessionCommand = commandHandlers.handleSessionCommand;
    const handleTextInput = commandHandlers.handleTextInput;
    const handlePhoneToggle = commandHandlers.handlePhoneToggle;
    const handleCameraCommand = commandHandlers.handleCameraCommand;
    const handleRingCommand = commandHandlers.handleRingCommand;
    const knownPages = { messages: true, calls: true, photos: true, apps: true, deck: true };

    function validPage(v) {
        return Lua.isTable(v) && knownPages[v.page] === true && Lua.isString(v.key)
            && (v.thread == null || Lua.isString(v.thread))
            && (v.offset == null || (Lua.isInteger(v.offset) && v.offset >= 0 && v.offset <= 5000))
            && (v.limit == null || (Lua.isInteger(v.limit) && v.limit >= 1 && v.limit <= 96));
    }

    Env.noctalia.state.watch("nl.command", function(raw) {
        const cmd = decode(raw);
        if (!Lua.isTable(cmd)) return;
        if (cmd.action === "page") {
            const v = cmd.value;
            if (!validPage(v) || !Lua.isString(cmd.device)) return;
            // A page command is also an explicit panel-open signal. State watchers may
            // coalesce the earlier visible command in the same frame; never drop the read.
            visibility.open = true;
            visibility.device = cmd.device;
            visibility.section = v.page;
            visibility.activePage = cmd;
            delete visibility.threads;
            if (v.page === "messages" && Lua.truthy(v.thread) && v.thread !== "" && validPage(v.threads)
                && v.threads.page === "messages" && Lua.or_(v.threads.thread, "") === "") {
                visibility.threads = { device: cmd.device, value: v.threads };
            }
            if (!Lua.truthy(visibility.threads) || !Lua.truthy(snapshot.threads) || snapshot.threads.key !== v.threads.key) {
                delete snapshot.threads;
            }
            pages.cancelInactiveRefreshes();
            if (Lua.truthy(visibility.threads)) readPage(visibility.threads, false, v.force === true, "threads");
            readPage(cmd, false);
        } else if (cmd.action === "page_leave") {
            delete visibility.activePage;
            delete visibility.threads;
            pages.cancelInactiveRefreshes();
            visibility.section = cmd.value === "guide" ? "guide" : "home";
            delete snapshot.page;
            delete snapshot.threads;
            publish();
        } else if (cmd.action === "page_action" && Lua.isTable(cmd.value)) {
            handlePageAction(cmd);
        } else if (cmd.action === "visible" || cmd.action === "files_after_close") {
            const fileHandoff = cmd.action === "files_after_close";
            visibility.open = !fileHandoff && (cmd.value === true || (Lua.isTable(cmd.value) && cmd.value.open === true));
            if (Lua.isString(cmd.device)) visibility.device = cmd.device;
            if (visibility.open) visibility.section = Lua.isTable(cmd.value) ? Lua.or_(cmd.value.page, "home") : "home";
            if (!fileHandoff) poll();
            if (!visibility.open) {
                delete visibility.activePage;
                delete visibility.threads;
                pages.cancelInactiveRefreshes();
                delete snapshot.threads;
                // Keep a completed view so reopening this same page can draw it before
                // the IPC cache reply. Pending/failed views must never stay stuck.
                if (Lua.truthy(snapshot.page) && snapshot.page.status === "ready" && !Lua.truthy(snapshot.page.partial)) {
                    snapshot.page.refreshing = false;
                } else delete snapshot.page;
                publish();
            }
            if (visibility.open) {
                pollTimeline();
                pollNotifications();
                pollSessions();
            } else if (fileHandoff) transfers.start(cmd, true);
        } else if (cmd.action === "refresh") {
            if (Lua.truthy(snapshot.filePickerUnavailable)) {
                delete snapshot.filePickerUnavailable;
                publish();
            }
            poll();
            pollTimeline();
            pollNotifications();
            pollSessions();
        } else if (cmd.action === "open") {
            launch(null);
        } else if (cmd.action === "open_releases") {
            const url = "https://github.com/thtbee/nectarlink/releases/tag/v0.1.7-nightly.2";
            if (!Lua.truthy(Env.noctalia.runAsync(["xdg-open", url]))) {
                Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.browser_failed", { url: url }));
            }
        } else if (cmd.action === "timeline") {
            launch("open-timeline");
        } else if (cmd.action === "clipboard") {
            transfers.start(cmd, false);
        } else if (cmd.action === "session" && Lua.isTable(cmd.value)) {
            handleSessionCommand(cmd);
        } else if (cmd.action === "type_text" && Lua.isString(cmd.value)) {
            handleTextInput(cmd);
        } else if (cmd.action === "phone_toggle" && Lua.isTable(cmd.value)) {
            handlePhoneToggle(cmd);
        } else if (cmd.action === "camera" && Lua.isString(cmd.device) && onlineDevice(cmd.device)) {
            handleCameraCommand(cmd);
        } else if (cmd.action === "ring" && Lua.isString(cmd.device) && onlineDevice(cmd.device)) {
            handleRingCommand(cmd);
        }
    });

    // The timer only reads and releases stalled busy flags. Expiring an action
    // advances its generation without resending the action.
    function update() {
        // Schedule reads and expire waits; an expired action may have reached the phone.
        clock.ticks += 1;
        // One small read-only Home warmup for this API binding. Going offline
        // briefly does not put Home (or any of the other tabs) back in the queue.
        const cacheEpoch = Lua.or_(snapshot.cacheEpoch, 0);
        if (snapshot.state === "ready" && visibility.warmedHome !== cacheEpoch) {
            for (const d of snapshot.devices) {
                if (Lua.truthy(d.online)) {
                    if (!Lua.truthy(visibility.open)) {
                        visibility.warmedHome = cacheEpoch;
                        pollTimeline(true);
                        pollNotifications(true);
                        pollSessions(true);
                    } else if (homeActive()) visibility.warmedHome = cacheEpoch;
                    break;
                }
            }
        }
        pages.expire();
        transfers.expire();
        if (Lua.truthy(snapshot.pageActionBusy) && clock.ticks - requests.actions.started >= limits.timeoutTicks) {
            requests.actions.generation += 1;
            snapshot.pageActionBusy = false;
            delete snapshot.pageActionResult;
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.action_timeout"));
            publish();
        }
        if (Lua.truthy(requests.sessions.pending) && clock.ticks - requests.sessions.started >= limits.timeoutTicks) {
            requests.sessions.generation += 1;
            requests.sessions.pending = false;
            snapshot.sessions = {};
            snapshot.sessionsState = "offline";
            publish();
        }
        if (Lua.truthy(snapshot.sessionBusy) && clock.ticks - requests.sessions.commandStarted >= limits.timeoutTicks) {
            requests.sessions.commandGeneration += 1;
            snapshot.sessionBusy = false;
            requests.sessions.refreshing = false;
            requests.sessions.generation += 1;
            requests.sessions.pending = false;
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.session_timeout"));
            publish();
            pollSessions();
        }
        if (Lua.truthy(snapshot.typeBusy) && clock.ticks - requests.typing.started >= limits.timeoutTicks) {
            requests.typing.generation += 1;
            snapshot.typeBusy = false;
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.type_timeout"));
            publish();
        }
        if (Lua.truthy(snapshot.controlBusy) && clock.ticks - requests.controls.started >= limits.timeoutTicks) {
            requests.controls.generation += 1;
            requests.controls.refreshing = false;
            snapshot.controlBusy = false;
            requests.devices.generation += 1;
            requests.devices.pending = false;
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.toggle_timeout"));
            publish();
            poll();
        }
        if (Lua.truthy(snapshot.cameraBusy) && clock.ticks - requests.camera.started >= limits.timeoutTicks) {
            requests.camera.generation += 1;
            snapshot.cameraBusy = false;
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.camera_timeout"));
            publish();
        }
        if (Lua.truthy(requests.timeline.pending) && clock.ticks - requests.timeline.started >= limits.timeoutTicks) {
            requests.timeline.generation += 1;
            requests.timeline.pending = false;
            snapshot.timeline = [];
            snapshot.timelineState = "offline";
            publish();
        }
        if (Lua.truthy(requests.notifications.pending) && clock.ticks - requests.notifications.started >= limits.timeoutTicks) {
            requests.notifications.generation += 1;
            requests.notifications.pending = false;
            snapshot.notifications = [];
            snapshot.notificationsState = "offline";
            publish();
        }
        if (Lua.truthy(snapshot.ringBusy) && clock.ticks - requests.ring.started >= limits.timeoutTicks) {
            requests.ring.generation += 1;
            requests.ring.refreshing = false;
            snapshot.ringBusy = false;
            requests.devices.generation += 1;
            requests.devices.pending = false;
            Env.noctalia.notifyError("NectarLink", Env.noctalia.tr("notifications.ring_timeout"));
            publish();
            poll();
        }
        // Release a stuck device read every 15 ticks (normally 30 seconds).
        // This does not resend any phone action.
        if (clock.ticks % 15 === 0 && Lua.truthy(requests.devices.pending)) {
            requests.devices.generation += 1;
            requests.devices.pending = false;
        }
        if ((Lua.truthy(visibility.open) && clock.ticks % 2 === 0) || (!Lua.truthy(visibility.open) && clock.ticks % 15 === 1)) poll();
        if (homeActive() && clock.ticks % 5 === 1) pollTimeline();
        if (homeActive() && clock.ticks % 3 === 1) pollNotifications();
        if (homeActive() && clock.ticks % 2 === 0) pollSessions();
        if (Lua.truthy(visibility.open) && Lua.truthy(visibility.activePage) && onlineDevice(visibility.activePage.device)) {
            const current = visibility.activePage;
            if (visibility.activePage.value.page === "calls" && clock.ticks % 3 === 0) {
                readPage(current, true, true);
            } else if (clock.ticks % 5 === 0 && (!Lua.truthy(pages.isIndex(current)) || Lua.or_(current.value.offset, 0) === 0)) {
                readPage(current, true, false);
                if (Lua.truthy(visibility.threads) && Lua.truthy(pages.isIndex(visibility.threads))
                    && Lua.or_(visibility.threads.value.offset, 0) === 0) {
                    readPage(visibility.threads, true, false, "threads");
                }
            }
        }
        warmup.update();
    }

    function onConfigChanged() {
        // Geometry already has a different cache key. Unrelated settings should
        // not discard photos, conversations or their navigation history.
        const active = visibility.activePage;
        if (Lua.truthy(active) && active.value.page === "apps" && active.value.limit !== geometry.appsLayout().limit) {
            delete visibility.activePage;
        }
        requests.devices.generation += 1;
        requests.devices.pending = false;
        requests.timeline.generation += 1;
        requests.timeline.pending = false;
        requests.notifications.generation += 1;
        requests.notifications.pending = false;
        requests.sessions.generation += 1;
        requests.sessions.pending = false;
        if (Env.noctalia.getConfig("panel_timeline") === false) {
            snapshot.timeline = [];
            delete snapshot.timelineState;
            publish();
        }
        if (Env.noctalia.getConfig("panel_notifications") === false) {
            snapshot.notifications = [];
            delete snapshot.notificationsState;
            publish();
        }
        poll();
        pollTimeline();
        pollNotifications();
        pollSessions();
    }

    return { update: update, onConfigChanged: onConfigChanged };
}
