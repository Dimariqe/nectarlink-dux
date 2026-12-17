.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "components.js" as Components
.import "pageMemory.js" as PageMemory
.import "access.js" as Access
.import "sharing.js" as Sharing
.import "pageItems.js" as PageItems
.import "uiPages.js" as UiPages
.import "phoneControls.js" as PhoneControls
.import "frame.js" as Frame
.import "home.js" as Home

// Panel controller: device selection, navigation, drafts and Noctalia entry points.
// ui/*.luau builds the interface; only the service handles HTTP and credentials.
function create() {
    const model = {
        // snapshot is service input; all other fields are local UI state.
        snapshot: {state: "unconfigured", devices: []},
        opened: false, selected: null, hovered: null, nonce: 0, renderedTree: null,
        appHoverNodes: {}, hotspotMenu: null,
        // Drafts belong to a device/thread; transport-only acknowledgement never clears them.
        drafts: {}, sentDrafts: {}, draftRevisions: {}, lastTypeSent: null,
        pageDrafts: {}, pageDraftRevisions: {},
        actionScope: 0, // Invalidate click handlers when the panel, phone or credentials change.
        actionAttempts: {page: 0, control: 0, transfer: 0}, actionReceipts: {},
        recipient: "", detail: null, detailPart: 0,
        // Keep offsets and cursors separate: API pages use different pagination schemes.
        page: "home", pageKey: null, pageDevice: null, offset: 0, cursors: [],
        before: null, beforeId: null, thread: null, threadList: {offset: 0, cursors: []},
        album: null, search: "", searchDraft: "", guideTopic: 1, lastCacheEpoch: null,
        appsSignature: null, fileHandoff: null
    };
    let render;
    function send(action, device, value) {
        model.nonce++;
        const command = {n: model.nonce, action: action};
        if (device != null) command.device = device;
        if (value != null) command.value = value;
        Env.noctalia.state.set("nl.command", Env.noctalia.json.encode(command));
    }
    const geometry = Components.layout, components = Components.create();
    const activeSession = components.activeSession, setting = components.setting;
    const appsLayout = components.appsLayout, titles = components.titles;
    const memory = PageMemory.create(model);
    function decode(raw) {
        if (!Lua.truthy(raw)) return null;
        try {
            const value = Env.noctalia.json.decode(raw);
            return Lua.isTable(value) && Lua.isTable(value.devices) ? value : null;
        } catch (_) {
            return null;
        }
    }
    function resetPage() {
        model.actionScope++;
        model.pageKey = null; model.pageRequested = false; model.offset = 0; model.cursors = [];
        model.before = null; model.beforeId = null; model.thread = null;
        model.threadList = {offset: 0, cursors: []};
        model.album = null; model.detail = null; model.search = ""; model.searchDraft = "";
        model.recipient = ""; model.pageView = null;
    }
    function pageQuery(page, thread, nav, limit, album, search) {
        const fields = [
            page, model.selected, Lua.or_(thread, ""),
            nav.offset == null ? "nil" : String(nav.offset),
            nav.before == null ? "nil" : String(nav.before),
            Lua.or_(nav.beforeId, ""), Lua.or_(album, ""), Lua.or_(search, ""), String(Lua.or_(limit, 0))
        ];
        for (let i = 0; i < fields.length; i++) {
            const value = fields[i];
            fields[i] = String(value.length) + ":" + value;
        }
        const query = {key: fields.join(""), page: page, offset: nav.offset, search: Lua.or_(search, "")};
        if (thread != null) query.thread = thread;
        if (nav.before != null) query.before = nav.before;
        if (nav.beforeId != null) query.before_id = nav.beforeId;
        if (limit != null) query.limit = limit;
        if (album != null) query.album = album;
        return query;
    }
    const limits = geometry.page.limits;
    function threadsQuery() { return pageQuery("messages", null, model.threadList, limits.messages); }
    function loadPage(force) {
        // One command binds both panes to the same phone and selection.
        const page = model.page;
        if (page === "home" || page === "guide" || !Lua.truthy(model.selected)
                || model.snapshot.state === "unauthorized" || model.snapshot.state === "unconfigured") return;
        const thread = Lua.truthy(model.thread) && model.thread.id !== "" ? Lua.or_(model.thread.id, null) : null;
        let query;
        if (page === "messages" && !Lua.truthy(thread)) {
            query = threadsQuery();
        } else {
            const limit = page === "messages" ? limits.thread : page === "calls" ? limits.calls
                : page === "apps" ? appsLayout().limit : null;
            query = pageQuery(page, thread, model, limit, model.album, model.search);
        }
        const key = query.key;
        if (model.pageKey === key && !Lua.truthy(force) && Lua.truthy(model.pageRequested)) return;
        model.pageKey = key;
        // Restore the local view BEFORE inter-entry dispatch: state.watch responds
        // later even when the service can answer without HTTP.
        model.pageView = memory.resolve(key, model.snapshot.state === "ready" ? Lua.or_(model.snapshot.page, null) : null);
        model.pageRequested = model.snapshot.state === "ready";
        if (!model.pageRequested) {
            if (Lua.truthy(model.pageView)) model.pageView.refreshing = false;
            return;
        }
        query.force = force === true;
        if (page === "messages" && Lua.truthy(thread)) query.threads = threadsQuery();
        send("page", model.selected, query);
    }
    function sectionDenied(snapshot, page, device) {
        return (Access.privatePage(page) && snapshot.privateMessages === false)
            || (page === "messages" && snapshot.messagesDenied === true)
            || (Lua.truthy(page) && Lua.truthy(device) && Lua.truthy(snapshot.deniedPages)
                && snapshot.deniedPages[page + ":" + device] === true);
    }
    function threadsView() {
        if (!Lua.truthy(model.selected)) return null;
        const key = threadsQuery().key;
        let view = model.pageView;
        if (Lua.truthy(view) && view.key === key) return view;
        view = model.snapshot.threads;
        if (Lua.truthy(view) && view.key === key && (view.status === "ready" || sectionDenied(model.snapshot, "messages", model.selected)))
            return view;
        if (sectionDenied(model.snapshot, "messages", model.selected)) return null;
        if (Lua.truthy(view) && view.key === key) return memory.resolve(key, view);
        return memory.saved(key);
    }
    function selectThread(thread, threadList) {
        if (!Lua.truthy(model.opened) || model.page !== "messages") return;
        if (Lua.truthy(thread) && Access.chatThread(thread.id)
                && !Access.allowsScope(model.snapshot.notificationPolicy, thread.appScope)) return;
        if (Lua.truthy(thread) && (thread.kind === "sms" || Access.smsThread(thread.id))
                && Lua.truthy(model.snapshot.smsDenied) && Lua.truthy(model.snapshot.smsDenied[model.selected])) return;
        memory.remember(model.pageView);
        if (Lua.truthy(threadList)) model.threadList = threadList;
        model.thread = thread == null ? null : thread;
        model.offset = 0; model.before = null; model.beforeId = null; model.cursors = [];
        model.detail = null; model.detailPart = 0;
        render();
    }
    function navigate(value) {
        if (!Lua.truthy(model.opened) || !Lua.truthy(titles[value]) || model.page === value) return;
        memory.remember(model.pageView);
        memory.save(model.pageDevice, model.page);
        model.page = value; model.hovered = null; model.hotspotMenu = null;
        resetPage();
        memory.restore(model.selected, value);
        if (value === "home" || value === "guide") send("page_leave", null, value);
        render();
    }
    const actionChannels = {
        page: {busy: "pageActionBusy", receipt: "pageActionRequestId", command: "page_action"},
        control: {busy: "controlBusy", receipt: "controlRequestId", command: "phone_toggle"},
        transfer: {busy: "transferBusy", receipt: "transferRequestId", command: "clipboard"}
    };
    function nowSeconds() {
        return Lua.truthy(Env.noctalia.nowMs) ? Env.noctalia.nowMs() / 1000 : Date.now() / 1000;
    }
    function actionBusy(channel) {
        let pending = model.actionReceipts[channel];
        // A command overwritten before the service sees it must not lock the UI
        // forever. Expiring the local wait never replays the command.
        if (Lua.truthy(pending) && !Lua.truthy(pending.received) && nowSeconds() - pending.started >= 30) {
            delete model.actionReceipts[channel];
            pending = null;
        }
        return [model.snapshot[actionChannels[channel].busy] === true || pending != null,
                Lua.truthy(pending) ? pending.kind : null];
    }
    function onlinePhone(device) {
        if (!Lua.truthy(device) || model.snapshot.state !== "ready") return null;
        for (const phone of model.snapshot.devices)
            if (phone.id === device && phone.online === true) return phone;
        return null;
    }
    function cancelTransferIntent() {
        if (!Lua.truthy(model.transferIntent)) return;
        if (Env.noctalia.state.get("nl.transferIntent") === model.transferIntent)
            Env.noctalia.state.set("nl.transferIntent", "");
        model.transferIntent = null;
        if (Lua.truthy(model.fileHandoff)) {
            model.fileHandoff = null;
            delete model.actionReceipts.transfer;
        }
    }
    function dispatch(channel, device, payload) {
        const requestId = Lua.randomHex(32);
        // Lock synchronously, before Noctalia delivers the click to the service.
        model.actionAttempts[channel]++;
        model.actionReceipts[channel] = {id: requestId, started: nowSeconds(), kind: Lua.or_(payload.action, payload.id)};
        payload.request_id = requestId;
        if (channel === "transfer") {
            payload.addressed = model.snapshot.extendedApi === true;
            payload.epoch = Lua.or_(model.snapshot.cacheEpoch, 0);
            model.transferIntent = requestId;
            Env.noctalia.state.set("nl.transferIntent", requestId);
            if (payload.action !== "clipboard") {
                model.fileHandoff = {device: device, value: payload};
                Env.noctalia.closePanel();
                return true;
            }
            model.lastClipboardClick = {device: device, time: nowSeconds()};
        }
        send(actionChannels[channel].command, device, payload);
        render();
        return true;
    }
    function bindAction(channel, device) {
        const page = model.page, scope = model.actionScope, attempt = model.actionAttempts[channel];
        return function(payload) {
            // A queued callback may belong to an old render, device or connection.
            if (!Lua.truthy(model.opened) || model.selected !== device || model.page !== page || model.actionScope !== scope
                    || model.actionAttempts[channel] !== attempt || actionBusy(channel)[0]) return false;
            const phone = onlinePhone(device);
            if (channel === "page") {
                if (payload.action === "photo" && sectionDenied(model.snapshot, "photos", device)) return false;
                if (payload.action !== "deck" && !Lua.truthy(phone)) return false;
                // The API still needs this explicit-intent flag; it does not imply a dialog.
                payload.confirm = true;
            } else if (channel === "transfer") {
                if (!Lua.truthy(phone) || !setting("panel_actions")
                        || !Lua.truthy(Sharing.recipient(model.snapshot.devices, device, model.snapshot.extendedApi))) return false;
                const last = model.lastClipboardClick;
                if (payload.action === "clipboard" && Lua.truthy(last) && last.device === device && nowSeconds() - last.time < 0.5)
                    return false;
            } else {
                const controls = Lua.truthy(phone) ? phone.controls : null;
                if (!setting("panel_controls") || !Lua.truthy(controls) || !Lua.truthy(controls.allowed)
                        || controls.allowed[payload.id] !== true) return false;
                const state = Lua.truthy(controls.state) ? controls.state[payload.id] : null;
                if (payload.id === "ringer") {
                    if ((state !== "ring" && state !== "vibrate" && state !== "silent") || state === payload.mode) return false;
                } else if (payload.id !== "hotspot" && (!Lua.isBool(state) || state === payload.on)) {
                    return false;
                }
                model.hotspotMenu = null;
            }
            return dispatch(channel, device, payload);
        };
    }
    // Explicit dependencies only; modules cannot read controller globals.
    const actions = {
        send: send, render: function() { render(); }, resetPage: resetPage, loadPage: loadPage,
        threadsView: threadsView, selectThread: selectThread, actionBusy: actionBusy, bindAction: bindAction, navigate: navigate
    };
    const items = PageItems.create(model, components, actions);
    const pages = UiPages.create(model, components, actions, items);
    const controls = PhoneControls.create(model, components, actions);
    const frame = Frame.create(model, components, actions);
    const home = Home.create(model, components, actions, controls, frame);
    const sidebarPage = pages.render, renderHomePage = home.render, renderFrame = frame.render;
    render = function() {
        if (!Lua.truthy(model.opened)) return;
        model.appHoverNodes = {};
        const ready = model.snapshot.state === "ready";
        let phone = null;
        for (const d of model.snapshot.devices) if (d.id === model.selected) phone = d;
        if (!Lua.truthy(phone)) {
            for (const d of model.snapshot.devices) {
                if (Lua.truthy(d.online)) { phone = d; break; }
            }
            phone = Lua.or_(phone, Lua.or_(model.snapshot.devices[0], null));
            // A brief API outage removes devices without changing the cached page owner.
            // A ready response without devices really does clear the selection.
            model.selected = Lua.truthy(phone) ? Lua.or_(phone.id, !ready ? Lua.or_(model.selected, null) : null)
                : !ready ? Lua.or_(model.selected, null) : null;
        }
        const online = ready && phone != null && phone.online === true;
        if (model.pageDevice !== model.selected) {
            cancelTransferIntent();
            memory.remember(model.pageView);
            memory.save(model.pageDevice, model.page);
            model.pageDevice = model.selected;
            resetPage();
            memory.restore(model.selected, model.page);
        }
        const layout = appsLayout(), signature = String(layout.names) + ":" + String(layout.limit);
        if (model.appsSignature !== signature) {
            model.appsSignature = signature;
            if (model.page === "apps") { model.pageKey = null; model.offset = 0; model.cursors = []; }
        }
        loadPage();
        const session = Lua.truthy(phone) && Lua.truthy(model.snapshot.sessions) ? model.snapshot.sessions[phone.id] : null;
        function canSession(kind) {
            return !Lua.truthy(model.snapshot.sessionBusy) && Lua.truthy(session)
                && Lua.or_(activeSession(session, kind),
                    online && Lua.truthy(session.allowed) ? session.allowed[kind] : null) === true;
        }
        if (Lua.truthy(model.snapshot.typeSent) && model.snapshot.typeSent !== model.lastTypeSent) {
            model.lastTypeSent = model.snapshot.typeSent;
            const id = model.snapshot.typeSentDevice;
            if (Lua.truthy(id) && model.drafts[id] === model.sentDrafts[id]) {
                model.drafts[id] = "";
                model.draftRevisions[id] = Lua.or_(model.draftRevisions[id], 0) + 1;
            }
        }
        if (model.selected !== model.hotspotMenu) model.hotspotMenu = null;
        const unavailable = !ready ? Env.noctalia.tr("common.no_connection")
            : !Lua.truthy(phone) ? Env.noctalia.tr("common.connect_phone") : Env.noctalia.tr("common.phone_offline");
        const width = geometry.contentWidth(setting("panel_navigation"));
        if (model.page !== "home") {
            const settingsButton = !setting("panel_navigation") ? frame.settingsButton() : null;
            renderFrame([sidebarPage(phone, online, width, settingsButton)]);
            return;
        }
        renderHomePage({
            phone: phone, online: online, ready: ready, session: session,
            canSession: canSession, unavailable: unavailable, width: width
        });
    };
    function onNavigate(value) { navigate(value); }
    function onIpc(event, value) { if (event === "navigate") onNavigate(value); }
    function onTileHover(state, key) {
        let nextHover = model.hovered;
        if (state === "true") nextHover = key;
        else if (model.hovered === key) nextHover = null;
        if (nextHover !== model.hovered) {
            const old = model.hovered;
            model.hovered = nextHover;
            if (Lua.truthy(model.renderedTree) && model.page === "apps"
                    && (!Lua.truthy(old) || Lua.truthy(model.appHoverNodes[old]))
                    && (!Lua.truthy(nextHover) || Lua.truthy(model.appHoverNodes[nextHover]))) {
                if (Lua.truthy(old)) model.appHoverNodes[old].props.fill = components.appTileFill(false);
                if (Lua.truthy(nextHover)) model.appHoverNodes[nextHover].props.fill = components.appTileFill(true);
                Env.noctalia.panelRender(model.renderedTree);
            } else {
                render();
            }
        }
    }
    let latestRaw = null;
    function acceptSnapshot(raw) {
        const value = decode(raw);
        if (!Lua.isTable(value)) return;
        const before = model.snapshot;
        const old = Lua.or_(before.pageRevocations, {}), current = Lua.or_(value.pageRevocations, {});
        function revoked(kind, device) {
            if (!Lua.truthy(kind)) return false;
            const scope = Lua.truthy(device) ? kind + ":" + device : kind;
            return old[kind] !== current[kind] || old[scope] !== current[scope];
        }
        function removed(device) { return Lua.truthy(device) && revoked("device", device); }
        function smsRevoked(device) {
            return Lua.truthy(device) && (revoked("sms", device) || (Lua.truthy(value.smsDenied) && Lua.truthy(value.smsDenied[device])));
        }
        function scrubSnapshotView(view) {
            if (!Lua.truthy(view) || view.kind !== "messages" || !Lua.truthy(value.smsDenied) || !Lua.truthy(value.smsDenied[view.device]))
                return view;
            if (Access.smsThread(view.thread)) return null;
            if (view.thread === "" && Lua.truthy(view.data)) view.data = Access.withoutSms(view.data);
            return view;
        }
        const page = scrubSnapshotView(value.page), threads = scrubSnapshotView(value.threads);
        if (page == null) delete value.page; else value.page = page;
        if (threads == null) delete value.threads; else value.threads = threads;
        const policy = value.notificationPolicy;
        if (Access.policyChanged(before.notificationPolicy, policy)) {
            const previousInstance = Lua.truthy(before.notificationPolicy) && before.notificationPolicy.instance !== policy.instance;
            function scrubNotificationView(view) {
                if (!Lua.truthy(view) || view.kind !== "messages" || !Lua.truthy(view.data)) return view;
                if (Access.chatThread(view.thread) && !Access.allowsScope(policy, view.data.appScope, previousInstance)) return null;
                if (view.thread === "") view.data = Access.withoutHiddenChats(view.data, policy, previousInstance);
                return view;
            }
            const nextPage = scrubNotificationView(value.page), nextThreads = scrubNotificationView(value.threads);
            if (nextPage == null) delete value.page; else value.page = nextPage;
            if (nextThreads == null) delete value.threads; else value.threads = nextThreads;
            memory.revokeChats(policy, previousInstance);
            if (model.page === "messages") {
                const thread = model.thread;
                if (Lua.truthy(thread) && Access.chatThread(thread.id)
                        && !Access.allowsScope(policy, thread.appScope, previousInstance)) {
                    // Keep the left pane and its cursor, but close the revoked detail.
                    model.actionScope++;
                    model.thread = null; model.detail = null; model.detailPart = 0;
                    model.offset = 0; model.before = null; model.beforeId = null; model.cursors = [];
                    model.pageKey = null; model.pageView = null;
                }
                model.pageRequested = false;
            }
        }
        if (removed(model.selected) || revoked(model.page, model.selected)
                || (sectionDenied(value, model.page, model.selected) && !sectionDenied(before, model.page, model.selected))) {
            resetPage();
        } else if (before.extendedApi !== value.extendedApi
                || (sectionDenied(before, model.page, model.selected) && !sectionDenied(value, model.page, model.selected))) {
            model.pageRequested = false;
        } else if (model.page === "messages" && Lua.truthy(model.selected) && revoked("sms", model.selected)) {
            if (Lua.truthy(model.thread) && (model.thread.kind === "sms" || Access.smsThread(model.thread.id))) resetPage();
            else model.pageRequested = false;
        }
        model.snapshot = value;
        if (Lua.truthy(model.transferIntent) && (value.state !== "ready" || before.extendedApi !== value.extendedApi
                || !Lua.truthy(Sharing.recipient(value.devices, model.selected, value.extendedApi)))) cancelTransferIntent();
        for (const name of Object.keys(actionChannels)) {
            const channel = actionChannels[name], pending = model.actionReceipts[name];
            if (Lua.truthy(pending)) {
                if (value[channel.receipt] === pending.id) pending.received = true;
                if (Lua.truthy(pending.received) && value[channel.busy] !== true) delete model.actionReceipts[name];
            }
        }
        if ((model.snapshot.cacheEpoch == null ? null : model.snapshot.cacheEpoch) !== model.lastCacheEpoch) {
            // Auth changes and service resets invalidate the read key, not the draft.
            cancelTransferIntent();
            model.lastCacheEpoch = model.snapshot.cacheEpoch == null ? null : model.snapshot.cacheEpoch;
            model.actionReceipts = {};
            memory.clear();
            resetPage();
            model.pageKey = null;
        }
        if (value.state === "unauthorized" || value.state === "unconfigured") {
            memory.clear();
            resetPage();
        } else {
            const known = {};
            if (value.state === "ready")
                for (const device of value.devices) known[device.id] = true;
            const pageFailure = Lua.truthy(value.page) && value.page.status === "failed" ? value.page : null;
            const deniedChat = Lua.truthy(pageFailure) && pageFailure.kind === "messages" && Lua.isString(pageFailure.thread)
                && pageFailure.thread.slice(0, 5) === "chat:"
                && (pageFailure.error === "chat_unavailable" || pageFailure.error === "permission"
                    || pageFailure.error === "feature_toggle_disabled" || pageFailure.error === "feature_unsupported"
                    || pageFailure.error === "feature_update_phone" || pageFailure.error === "feature_update_desktop");
            if (deniedChat && model.page === "messages" && model.selected === pageFailure.device
                    && Lua.truthy(model.thread) && model.thread.id === pageFailure.thread) {
                model.detail = null; model.detailPart = 0;
            }
            memory.discard(function(saved) {
                return (Lua.truthy(saved.device) && value.state === "ready" && !Lua.truthy(known[saved.device]))
                    || (deniedChat && saved.device === pageFailure.device && saved.kind === "messages" && saved.thread === pageFailure.thread)
                    || removed(saved.device) || sectionDenied(value, saved.kind, saved.device) || revoked(saved.kind, saved.device);
            });
            memory.revokeSms(smsRevoked);
            memory.remember(value.page);
            if (model.page === "messages" && Lua.truthy(model.selected) && !sectionDenied(value, "messages", model.selected))
                memory.remember(value.threads, threadsQuery().key);
            if (Lua.truthy(model.pageKey)) {
                model.pageView = memory.resolve(model.pageKey, value.state === "ready" ? Lua.or_(value.page, null) : null);
                if (value.state !== "ready" && Lua.truthy(model.pageView)) model.pageView.refreshing = false;
                if (model.page === "photos" && Lua.truthy(model.detail) && Lua.truthy(model.pageView) && Lua.truthy(model.pageView.data)) {
                    for (const photo of Lua.or_(model.pageView.data.items, [])) {
                        if (photo.id === model.detail.id && photo.thumbnailPath !== model.detail.thumbnailPath) {
                            model.detail = photo;
                            break;
                        }
                    }
                }
            }
        }
    }
    Env.noctalia.state.watch("nl.snapshot", function(raw) {
        // A hidden panel neither builds UI nor decodes every background snapshot.
        // Retain only the latest raw input; drafts and navigation remain in memory.
        latestRaw = raw;
        if (!Lua.truthy(model.opened)) return;
        acceptSnapshot(raw);
        render();
    });
    function onOpen() {
        model.opened = true; model.hovered = null; model.hotspotMenu = null;
        acceptSnapshot(Lua.or_(Env.noctalia.state.get("nl.snapshot"), latestRaw));
        model.pageKey = null;
        send("visible", model.selected, {open: true, page: model.page});
        render();
    }
    function onClose() {
        memory.remember(model.pageView);
        memory.save(model.pageDevice, model.page);
        model.opened = false; model.actionScope++; model.hovered = null;
        model.pageKey = null; model.detail = null; model.hotspotMenu = null;
        const handoff = model.fileHandoff;
        model.fileHandoff = null;
        if (Lua.truthy(handoff)) {
            // One state message carries both the close and its explicit file intent.
            send("files_after_close", handoff.device, handoff.value);
        } else {
            send("visible", model.selected, false);
        }
    }
    function onConfigChanged() {
        if (!setting("panel_controls")) model.hotspotMenu = null;
        render();
    }
    return {
        onOpen: onOpen, onClose: onClose, onConfigChanged: onConfigChanged,
        onNavigate: onNavigate, onIpc: onIpc, onTileHover: onTileHover
    };
}
