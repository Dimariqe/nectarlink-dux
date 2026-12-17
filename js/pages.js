.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "cacheSize.js" as CacheSize
.import "access.js" as Access
.import "pageData.js" as PageData

// Bounded read-only cache. One request per key; epoch discards obsolete replies.
// This module cannot send SMS, dial or execute Deck actions.
var TTL_TICKS = { messages: 10, calls: 2, photos: 60, apps: 150, deck: 15 };
var SURFACES = ["page", "threads"];

function featureReason(data, page) {
    if (data.unsupported === true) return "feature_unsupported";
    const upgrade = data.upgrade;
    if (!Lua.isTable(upgrade)) return "permission";
    if (page === "apps" && data.feature === "mirroring.app_windows"
        && upgrade.action === "raisePower" && upgrade.target === "elevated") return "apps_elevated";
    if (upgrade.action === "enableToggle") return "feature_toggle_disabled";
    if (upgrade.action === "updateApp") {
        if (upgrade.target === "phone") return "feature_update_phone";
        if (upgrade.target === "desktop") return "feature_update_desktop";
    }
    return "permission";
}

// @class NectarLinkPageQuery
// @field page NectarLinkSection
// @field key string
// @field thread string?
// @field album string?
// @field before number?
// @field before_id string?
// @field offset number?
// @field search string?
// @field limit number?
// @field force boolean?
//
// @class NectarLinkPageCommand
// @field device string
// @field value NectarLinkPageQuery
//
// @class NectarLinkPageScope
// @field device string
// @field kind NectarLinkSection
// @field thread string
//
// @class NectarLinkPageFailure: NectarLinkPageScope
// @field untilTick integer
// @field reason string

// Own the response cache, its in-flight jobs, and the UI projections.
function create(visibility, clock, snapshot, api, publish, onlineDevice, limits, privateDenied) {
    const credentials = api.credentials;
    const request = api.request;
    const maxBytes = Lua.or_(limits.pageCacheBytes, 4 * 1024 * 1024);
    const cache = { entries: {}, jobs: {}, failures: {}, epoch: 0, used: 0 };
    let lastPhoto = {};
    let callLogDenied = {};

    function resetPages() {
        cache.entries = {};
        cache.jobs = {};
        cache.failures = {};
        lastPhoto = {};
        callLogDenied = {};
        cache.epoch += 1;
        delete snapshot.page;
        delete snapshot.threads;
        snapshot.cacheEpoch = cache.epoch;
        delete snapshot.messagesDenied;
        delete snapshot.deniedPages;
        delete snapshot.pageRevocations;
        delete snapshot.smsDenied;
    }

    // @param command NectarLinkPageCommand
    // @return boolean
    function threadIndex(command) {
        const query = command.value;
        return snapshot.pageCacheV2 === true && query.page === "messages" && Lua.or_(query.thread, "") === "";
    }

    // Length prefixes keep separator characters in IDs and searches unambiguous.
    // @param command NectarLinkPageCommand
    // @return string
    function pageIdentity(command) {
        const query = command.value;
        if (threadIndex(command)) return "threads:" + command.device;
        const fields = [
            command.device,
            query.page,
            Lua.or_(query.thread, ""),
            Lua.or_(query.album, ""),
            String(Lua.or_(query.before, "")),
            Lua.or_(query.before_id, ""),
            String(Lua.or_(query.offset, 0)),
            Lua.or_(query.search, ""),
            String(Lua.or_(query.limit, 5))
        ];
        for (let i = 0; i < fields.length; i++) {
            const text = String(fields[i]);
            fields[i] = String(text.length) + ":" + text;
        }
        return fields.join("");
    }

    function cacheTime() {
        return Lua.truthy(Env.noctalia.nowMs)
            ? Lua.or_(Env.noctalia.nowMs(), clock.ticks * limits.updateIntervalMs)
            : clock.ticks * limits.updateIntervalMs;
    }

    function showPage(command, entry, refreshing, stale, err, preparedData, reason, surface) {
        let data = Lua.truthy(preparedData) ? preparedData
            : (Lua.truthy(entry) ? PageData.previews(entry.data, command.value.page, undefined)[0] : null);
        if (Lua.truthy(data) && threadIndex(command)) {
            const query = command.value;
            const offset = Lua.or_(query.offset, 0), limit = Lua.or_(query.limit, 7);
            const items = [];
            for (let i = offset; i < Math.min(offset + limit, data.items.length); i++) items.push(data.items[i]);
            const sliced = { items: items, more: data.items.length > offset + limit };
            if (data.notice != null) sliced.notice = data.notice;
            data = sliced;
        }
        const view = {
            key: command.value.key,
            device: command.device,
            kind: command.value.page,
            thread: Lua.or_(command.value.thread, ""),
            status: Lua.truthy(data) ? "ready" : Lua.or_(err, "loading"),
            refreshing: Lua.or_(refreshing, false),
            stale: Lua.or_(stale, false)
        };
        if (data != null) view.data = data;
        if (reason != null) view.error = reason;
        if (Lua.truthy(entry) && Lua.truthy(entry.partial)) view.partial = entry.partial;
        snapshot[Lua.or_(surface, "page")] = view;
    }

    function forCurrent(key, apply) {
        if (!Lua.truthy(visibility.open)) return;
        if (Lua.truthy(visibility.activePage) && pageIdentity(visibility.activePage) === key) {
            apply(visibility.activePage, "page");
        }
        if (Lua.truthy(visibility.threads) && pageIdentity(visibility.threads) === key) {
            apply(visibility.threads, "threads");
        }
    }

    function emitPage(key, entry, refreshing, stale, status, reason) {
        forCurrent(key, function(command, surface) {
            showPage(command, entry, refreshing, stale, status, null, reason, surface);
        });
        publish();
    }

    function isLanding(query) {
        return Lua.or_(query.thread, "") === "" && Lua.or_(query.album, "") === ""
            && Lua.or_(query.offset, 0) === 0 && query.before == null && Lua.or_(query.search, "") === "";
    }

    function trimPages() {
        // Entry counts alone are insufficient: one page may contain large text.
        // Estimate sizes on response arrival, not on every warm read.
        while (true) {
            let count = 0, bytes = 0, oldest = null, stamp = Infinity, rank = Infinity;
            for (const key of Object.keys(cache.entries)) {
                const entry = cache.entries[key];
                count += 1;
                if (!Lua.truthy(entry.weight)) entry.weight = CacheSize.size(entry.data, maxBytes);
                bytes += entry.weight;
                const priority = (Lua.truthy(entry.landing) || lastPhoto[entry.device] === key) ? 1 : 0;
                if (priority < rank || (priority === rank && entry.used < stamp)) {
                    oldest = key;
                    stamp = entry.used;
                    rank = priority;
                }
            }
            if (count <= limits.pageCacheLimit && bytes <= maxBytes) return;
            delete cache.entries[oldest];
        }
    }

    // Record why a page is in cooldown, even when it has no cached response.
    // @param key string
    // @param scope NectarLinkPageScope
    // @param reason string
    function deferRead(key, scope, reason) {
        // @type NectarLinkPageFailure
        cache.failures[key] = {
            device: scope.device, kind: scope.kind, thread: scope.thread,
            untilTick: clock.ticks + limits.pageRetryTicks, reason: reason
        };
    }

    function clearFailures(matches) {
        for (const key of Object.keys(cache.failures)) {
            if (Lua.truthy(matches(cache.failures[key]))) delete cache.failures[key];
        }
    }

    function invalidateKind(device, kind, thread) {
        function matches(e) {
            return (!Lua.truthy(device) || e.device === device) && (!Lua.truthy(kind) || e.kind === kind)
                && (!Lua.truthy(thread) || e.thread === thread);
        }
        for (const key of Object.keys(cache.entries)) {
            if (matches(cache.entries[key])) delete cache.entries[key];
        }
        for (const key of Object.keys(cache.jobs)) {
            if (matches(cache.jobs[key])) delete cache.jobs[key];
        }
        clearFailures(matches);
        if (!Lua.truthy(kind) || kind === "photos") {
            if (Lua.truthy(device)) delete lastPhoto[device];
            else lastPhoto = {};
        }
        if (Lua.truthy(device) && !Lua.truthy(kind)) delete callLogDenied[device];
        for (const surface of SURFACES) {
            const shown = snapshot[surface];
            if (Lua.truthy(shown) && matches(shown)) delete snapshot[surface];
        }
    }

    function deny(device, kind, reason) {
        invalidateKind(device, kind);
        const scope = Lua.truthy(device) ? kind + ":" + device : kind;
        snapshot.pageRevocations = Lua.or_(snapshot.pageRevocations, {});
        snapshot.pageRevocations[scope] = Lua.or_(snapshot.pageRevocations[scope], 0) + 1;
        if (!Lua.truthy(device) && kind === "messages") {
            snapshot.messagesDenied = true;
        } else if (Lua.truthy(device)) {
            snapshot.deniedPages = Lua.or_(snapshot.deniedPages, {});
            snapshot.deniedPages[scope] = true;
        }
        function showDenied(current, surface) {
            if (Lua.truthy(current) && current.value.page === kind && (!Lua.truthy(device) || current.device === device)) {
                deferRead(pageIdentity(current), {
                    device: current.device, kind: kind, thread: Lua.or_(current.value.thread, "")
                }, reason);
                showPage(current, null, false, false, "failed", null, reason, surface);
            }
        }
        if (Lua.truthy(visibility.open)) {
            showDenied(visibility.activePage, "page");
            showDenied(visibility.threads, "threads");
        }
    }

    function revokePrivate(denied) {
        for (const kind of ["messages", "calls", "photos"]) {
            if (Lua.truthy(denied)) {
                deny(null, kind, "private_api_disabled");
            } else {
                invalidateKind(null, kind);
                snapshot.pageRevocations = Lua.or_(snapshot.pageRevocations, {});
                snapshot.pageRevocations[kind] = Lua.or_(snapshot.pageRevocations[kind], 0) + 1;
            }
        }
    }

    function allowPrivate() {
        delete snapshot.messagesDenied;
        clearFailures(function(failure) { return failure.reason === "private_api_disabled"; });
    }

    function setNotificationPolicy(policy, previousInstance) {
        function readsChats(entry) {
            return entry.kind === "messages" && !Lua.truthy(Access.smsThread(entry.thread));
        }
        for (const key of Object.keys(cache.jobs)) {
            if (readsChats(cache.jobs[key])) {
                delete cache.jobs[key];
                delete cache.failures[key];
            }
        }
        clearFailures(function(failure) { return failure.reason === "chat_unavailable"; });
        function scrub(entry) {
            if (!readsChats(entry)) return true;
            if (Lua.truthy(Access.chatThread(entry.thread))) {
                return Lua.truthy(entry.data) && Access.allowsScope(policy, entry.data.appScope, previousInstance);
            }
            const data = Access.withoutHiddenChats(entry.data, policy, previousInstance);
            if (data !== entry.data) {
                entry.data = data;
                delete entry.weight;
            }
            return true;
        }
        for (const key of Object.keys(cache.entries)) {
            const entry = cache.entries[key];
            if (!Lua.truthy(scrub(entry))) delete cache.entries[key];
            else if (entry.kind === "messages" && entry.thread === "") {
                entry.policyStale = true; // A now-visible chat may need to be added back.
                delete cache.failures[key];
            }
        }
        for (const surface of SURFACES) {
            const view = snapshot[surface];
            if (Lua.truthy(view) && readsChats(view)) {
                if (!Lua.truthy(scrub(view))) delete snapshot[surface];
                else view.refreshing = false;
            }
        }
    }

    function allowApps(device) {
        if (Lua.truthy(snapshot.deniedPages)) delete snapshot.deniedPages["apps:" + device];
        clearFailures(function(failure) { return failure.device === device && failure.kind === "apps"; });
    }

    function smsDenied(device) {
        return snapshot.smsDenied != null && snapshot.smsDenied[device] === true;
    }

    function setSmsAccess(device, allowed) {
        if (allowed === true) {
            if (Lua.truthy(snapshot.smsDenied)) delete snapshot.smsDenied[device];
            return;
        }
        if (allowed !== false || smsDenied(device)) return;
        snapshot.smsDenied = Lua.or_(snapshot.smsDenied, {});
        snapshot.smsDenied[device] = true;
        snapshot.pageRevocations = Lua.or_(snapshot.pageRevocations, {});
        const scope = "sms:" + device;
        snapshot.pageRevocations[scope] = Lua.or_(snapshot.pageRevocations[scope], 0) + 1;
        function matches(e) {
            return e.device === device && e.kind === "messages" && (e.thread === "" || Lua.truthy(Access.smsThread(e.thread)));
        }
        for (const key of Object.keys(cache.entries)) {
            const entry = cache.entries[key];
            if (matches(entry)) {
                if (Lua.truthy(Access.smsThread(entry.thread))) delete cache.entries[key];
                else {
                    entry.data = Access.withoutSms(entry.data);
                    delete entry.weight;
                    entry.failed = true;
                }
            }
        }
        for (const key of Object.keys(cache.jobs)) {
            if (matches(cache.jobs[key])) delete cache.jobs[key];
        }
        clearFailures(matches);
        for (const surface of SURFACES) {
            const view = snapshot[surface];
            if (Lua.truthy(view) && matches(view)) {
                if (Lua.truthy(Access.smsThread(view.thread))) delete snapshot[surface];
                else {
                    view.data = Access.withoutSms(view.data);
                    view.refreshing = false;
                }
            }
        }
    }

    let readPage;
    function followRefresh(key, job) {
        if (!Lua.truthy(job.refreshRequested) || job.epoch !== cache.epoch) return;
        forCurrent(key, function(current, pane) {
            if (Lua.truthy(job.refreshRequested)) {
                delete job.refreshRequested;
                readPage(current, false, true, pane);
            }
        });
    }

    function keepPreview(key, job) {
        const previous = cache.entries[key];
        if ((Lua.truthy(previous) && !Lua.truthy(previous.partial)) || !Lua.truthy(job.preview)
            || !Lua.truthy(job.preview.partial)) return;
        const data = job.preview.data;
        const weight = CacheSize.size(data, maxBytes);
        if (weight > maxBytes) return;
        cache.used += 1;
        cache.entries[key] = {
            data: data, partial: true, at: cacheTime(), used: cache.used, weight: weight,
            device: job.device, kind: job.kind, thread: job.thread
        };
        trimPages();
    }

    function currentJob(key, job) {
        return cache.jobs[key] === job && job.epoch === cache.epoch;
    }

    // Drop only the data covered by a confirmed authorization failure.
    function rejectRead(key, job, status, data) {
        if (status === 401) {
            resetPages();
            snapshot.state = "unauthorized";
            snapshot.error = "unauthorized";
        } else {
            const code = Lua.isTable(data) ? data.error : null;
            const device = job.device, section = job.kind, thread = job.thread;
            if (section === "messages" && Lua.truthy(Access.chatThread(thread))
                && ((status === 404 && code === "chat_unavailable") || (status === 403 && code === "feature_denied"))) {
                // Older desktop builds report an individual hidden chat as a feature denial.
                const reason = status === 404 ? "chat_unavailable" : featureReason(data, section);
                invalidateKind(device, section, thread);
                const current = visibility.activePage;
                if (Lua.truthy(visibility.open) && Lua.truthy(current) && current.device === device
                    && current.value.page === section && current.value.thread === thread) {
                    deferRead(pageIdentity(current), job, reason);
                    showPage(current, null, false, false, "failed", null, reason);
                }
            } else if (status === 403 && section === "messages" && code === "sms_denied") {
                setSmsAccess(device, false);
                if (cache.jobs[key] === job) delete cache.jobs[key];
            } else if (status === 403 && code === "not_allowed" && Lua.truthy(Access.privatePage(section))) {
                privateDenied();
            } else if (status === 403 && code === "feature_denied") {
                const reason = featureReason(data, section);
                deny(device, section, reason);
                deferRead(key, job, reason);
            } else return false;
        }
        publish();
        return true;
    }

    function savePage(key, job, data, at) {
        cache.used += 1;
        const entry = {
            data: data, at: Lua.truthy(at) ? at : cacheTime(), used: cache.used,
            device: job.device, kind: job.kind, weight: CacheSize.size(data, maxBytes),
            thread: job.thread, landing: job.landing
        };
        // Oversized but valid replies can be displayed without entering the LRU.
        if (entry.weight <= maxBytes) cache.entries[key] = entry;
        else delete cache.entries[key];
        delete cache.failures[key];
        trimPages();
        return entry;
    }

    function failRead(key, job, reason) {
        delete cache.jobs[key];
        keepPreview(key, job);
        deferRead(key, job, reason);
        const previous = cache.entries[key];
        if (Lua.truthy(previous)) {
            previous.failed = true;
            previous.error = reason;
        }
        return Lua.or_(previous, job.preview);
    }

    // Read or display a cached page, joining any in-flight request for the same key.
    // @param command NectarLinkPageCommand
    // @param quiet boolean?
    // @param force boolean?
    // @param surface ("page"|"threads"|"warm")?
    readPage = function(command, quiet, force, surface) {
        // Quiet reads do not queue another refresh; only an explicit click does.
        const [config, credentialError] = credentials();
        if (!Lua.truthy(config)) {
            resetPages();
            snapshot.state = "unconfigured";
            if (credentialError == null) delete snapshot.error;
            else snapshot.error = credentialError;
            publish();
            return;
        }
        const query = command.value, device = command.device;
        let reason = null;
        if (!Lua.truthy(snapshot.extendedApi)) reason = "unsupported";
        else if (snapshot.privateMessages === false && Lua.truthy(Access.privatePage(query.page))) reason = "private_api_disabled";
        if (Lua.truthy(reason)) {
            if (!Lua.truthy(quiet)) {
                showPage(command, null, false, false, "failed", null, reason, surface);
                publish();
            }
            return;
        }
        const thread = Lua.or_(query.thread, "");
        if (query.page === "messages" && smsDenied(device) && Lua.truthy(Access.smsThread(thread))) {
            if (!Lua.truthy(quiet)) {
                showPage(command, null, false, false, "failed", null, "sms_denied", surface);
                publish();
            }
            return;
        }
        const key = pageIdentity(command);
        const index = threadIndex(command);
        const warm = surface === "warm";
        const progressivePhoto = snapshot.pageCacheV2 === true && query.page === "photos";
        if (!warm && !Lua.truthy(quiet) && query.page === "photos") lastPhoto[device] = key;
        const entry = cache.entries[key];
        if (Lua.truthy(entry)) {
            cache.used += 1;
            entry.used = cache.used;
        }
        let valid = true, displayData = null;
        if (Lua.truthy(entry)) [displayData, valid] = PageData.previews(entry.data, query.page, undefined);
        const now = Lua.truthy(entry) ? cacheTime() : null;
        const age = Lua.truthy(entry) ? now - entry.at : 0;
        const pendingDetails = progressivePhoto && Lua.truthy(entry) && Lua.truthy(entry.detailsRetryAt);
        const retryDetails = pendingDetails && !Lua.truthy(quiet) && force !== true && query.force !== true
            && now >= entry.detailsRetryAt;
        const fresh = Lua.truthy(entry) && !Lua.truthy(entry.partial) && !Lua.truthy(entry.failed)
            && !Lua.truthy(entry.policyStale) && age >= 0
            && age < Lua.or_(TTL_TICKS[query.page], 10) * limits.updateIntervalMs && Lua.truthy(valid);
        if (query.page !== "deck" && !Lua.truthy(onlineDevice(device))) {
            if (!warm) {
                showPage(command, entry, false, true, "failed", displayData, "phone_offline", surface);
                publish();
            }
            return;
        }
        force = force === true || (!Lua.truthy(quiet) && query.force === true);
        const backendForce = force || (Lua.truthy(entry) && Lua.or_(entry.failed, false));
        const pending = cache.jobs[key];
        if (!Lua.truthy(quiet) && (Lua.truthy(entry) || Lua.truthy(pending))) {
            showPage(command, Lua.or_(entry, Lua.truthy(pending) ? pending.preview : null), pending != null,
                entry != null && !fresh, null, displayData, Lua.truthy(entry) ? entry.error : null, surface);
            publish();
        }
        // Every offset reads the same index. Paging never waits for a phone
        // refresh: that is done explicitly or by the scheduler.
        if (!force && !retryDetails
            && (fresh || (index && Lua.truthy(entry) && !Lua.truthy(entry.partial)
                && !Lua.truthy(entry.policyStale) && !Lua.truthy(quiet)))) return;
        if (Lua.truthy(pending)) {
            if (!Lua.truthy(quiet)) {
                if (force && !Lua.truthy(pending.forced)) pending.refreshRequested = true;
                if (!Lua.truthy(entry) && Lua.truthy(pending.localPreview)) pending.localPreview(query);
            }
            return;
        }
        const failure = cache.failures[key];
        if (!force && Lua.truthy(failure) && clock.ticks < failure.untilTick) {
            if (!Lua.truthy(entry) && !warm) {
                // Retain the last error reason while throttling repeated reads.
                showPage(command, null, false, true, "failed", null, failure.reason, surface);
                publish();
            }
            return;
        }
        const job = {
            epoch: cache.epoch, started: clock.ticks, device: device, kind: query.page, thread: thread,
            forced: backendForce,
            landing: index || ((query.page === "apps" || query.page === "photos") && isLanding(query))
        };
        function loadDetails(result, data, ids) {
            job.preview = result;
            job.details = true;
            job.started = clock.ticks;
            emitPage(key, result, true, false);
            request("/v1/page", { device: device, page: "photos", photo_ids: ids, force: force }, function(ok, status, details) {
                if (!currentJob(key, job) || rejectRead(key, job, status, details)) return;
                delete cache.jobs[key];
                let failed = true;
                if (Lua.truthy(ok) && Lua.truthy(PageData.valid(details))) {
                    const [merged, complete] = PageData.mergePhotoDetails(data, details);
                    failed = !Lua.truthy(complete);
                    result = savePage(key, job, merged, result.at);
                }
                if (failed) {
                    result.detailsRetryAt = cacheTime() + limits.pageRetryTicks * limits.updateIntervalMs;
                    result.error = "photo_details_unavailable";
                } else {
                    delete result.detailsRetryAt;
                    delete result.error;
                }
                emitPage(key, result, false, failed, null, result.error);
                followRefresh(key, job);
            }, config);
        }
        cache.jobs[key] = job;
        if (retryDetails) {
            loadDetails(entry, displayData, PageData.missingThumbnails(displayData));
            return;
        }
        if (!warm && (!Lua.truthy(quiet) || !Lua.truthy(entry))) {
            showPage(command, entry, true, entry != null, null, displayData, null, surface);
            publish();
        }
        function localPreview(visibleQuery) {
            if (Lua.truthy(job.localPreviewStarted) || Lua.truthy(snapshot.messagesDenied)
                || !Lua.truthy(snapshot.localMessageThreads) || Lua.or_(visibleQuery.offset, 0) !== 0
                || !currentJob(key, job)) return;
            job.localPreviewStarted = true;
            const body = { device: device, page: "messages", local_only: true };
            if (visibleQuery.limit != null) body.limit = visibleQuery.limit;
            if (index) body.thread_index = index;
            request("/v1/page", body, function(ok, status, data) {
                if (!currentJob(key, job) || rejectRead(key, job, status, data)) return;
                if (Lua.truthy(ok) && Lua.truthy(PageData.valid(data)) && data.items.length > 0) {
                    if (smsDenied(device)) data = Access.withoutSms(data);
                    data = Access.withoutHiddenChats(data, snapshot.notificationPolicy);
                    job.preview = { data: data, partial: true };
                    emitPage(key, job.preview, true, true);
                }
            }, config);
        }
        if (!Lua.truthy(entry) && query.page === "messages" && thread === "") {
            job.localPreview = localPreview;
            if (!warm) {
                localPreview(query);
                if (!currentJob(key, job)) return;
            }
        }
        const body = { device: device, page: query.page, force: backendForce };
        for (const field of ["thread", "album", "before", "before_id", "offset", "search", "limit"]) {
            if (query[field] != null) body[field] = query[field];
        }
        if (index) body.thread_index = index;
        if (progressivePhoto) body.photo_rows_only = progressivePhoto;
        request("/v1/page", body, function(ok, status, data, reason) {
            // Removed/replaced job or changed epoch: this response no longer has an owner.
            if (!currentJob(key, job) || rejectRead(key, job, status, data)) return;
            if (Lua.truthy(ok) && !Lua.truthy(PageData.valid(data))) {
                ok = false;
                reason = "invalid_response";
            }
            if (!Lua.truthy(ok)) {
                if (status === 409 && Lua.isTable(data) && data.error === "timeout") reason = "timeout";
                reason = Lua.or_(reason, status === 404 ? "unsupported" : "request_failed");
                emitPage(key, failRead(key, job, reason), false, true, status === 404 ? "unsupported" : "failed", reason);
                followRefresh(key, job);
                return;
            }
            if (query.page === "messages" && thread === "") {
                if (smsDenied(device)) data = Access.withoutSms(data);
                data = Access.withoutHiddenChats(data, snapshot.notificationPolicy);
            } else if (query.page === "messages" && Lua.truthy(Access.chatThread(thread))
                && !Lua.truthy(Access.allowsScope(snapshot.notificationPolicy, data.appScope))) {
                rejectRead(key, job, 404, { error: "chat_unavailable" });
                return;
            }
            if (query.page === "messages" && (Lua.truthy(data.smsIncomplete) || Lua.truthy(data.localChatsIncomplete))) {
                const previous = cache.entries[key];
                if ((!Lua.truthy(previous) || Lua.truthy(previous.partial))
                    && (index || Lua.or_(query.offset, 0) === 0) && data.items.length > 0) {
                    job.preview = { data: data, partial: true };
                }
                const incomplete = Lua.truthy(data.localChatsIncomplete) ? "local_chats_unavailable" : "sms_unavailable";
                emitPage(key, failRead(key, job, incomplete), false, true, "failed", incomplete);
                followRefresh(key, job);
                return;
            }
            if (query.page === "messages") delete snapshot.messagesDenied;
            if (query.page === "calls" && data.log != null) {
                if (data.log === false && !Lua.truthy(callLogDenied[device])) {
                    invalidateKind(device, "calls");
                    snapshot.pageRevocations = Lua.or_(snapshot.pageRevocations, {});
                    const scope = "calls:" + device;
                    snapshot.pageRevocations[scope] = Lua.or_(snapshot.pageRevocations[scope], 0) + 1;
                }
                if (data.log === false) callLogDenied[device] = true;
                else delete callLogDenied[device];
            }
            if (Lua.truthy(snapshot.deniedPages)) delete snapshot.deniedPages[query.page + ":" + device];
            let ids = null;
            if (progressivePhoto) {
                ids = PageData.missingThumbnails(data);
                if (ids.length === 0 && Lua.truthy(data.albums) && !force) ids = null;
                const previous = cache.entries[key];
                if (!Lua.truthy(data.albums) && Lua.truthy(previous)) {
                    if (previous.data.albums == null) delete data.albums;
                    else data.albums = previous.data.albums;
                }
            }
            const result = savePage(key, job, data);
            if (!Lua.truthy(ids)) {
                delete cache.jobs[key];
                emitPage(key, result, false, false);
                followRefresh(key, job);
                return;
            }

            // The grid is ready; album metadata and missing images do not gate it.
            loadDetails(result, data, ids);
        }, config);
    };

    function timeout(key, job) {
        if (!currentJob(key, job)) return;
        let entry = null, reason = null;
        if (Lua.truthy(job.details)) {
            delete cache.jobs[key];
            entry = cache.entries[key];
            reason = "photo_details_unavailable";
            if (Lua.truthy(entry)) {
                // Detail failures have their own deadline; the rows remain usable.
                entry.detailsRetryAt = cacheTime() + limits.pageRetryTicks * limits.updateIntervalMs;
                entry.error = reason;
                delete cache.failures[key];
            } else deferRead(key, job, "timeout");
        } else {
            reason = "timeout";
            entry = failRead(key, job, reason);
        }
        emitPage(key, Lua.or_(entry, job.preview), false, true, "failed", reason);
        followRefresh(key, job);
    }

    // Expire reads and their cooldowns without exposing the cache to the scheduler.
    function expire() {
        let expired = null;
        for (const key of Object.keys(cache.jobs)) {
            const job = cache.jobs[key];
            if (clock.ticks - job.started >= limits.timeoutTicks) {
                expired = Lua.or_(expired, {});
                expired[key] = job;
            }
        }
        if (Lua.truthy(expired)) {
            for (const key of Object.keys(expired)) timeout(key, expired[key]);
        }
        for (const key of Object.keys(cache.failures)) {
            if (clock.ticks >= cache.failures[key].untilTick) delete cache.failures[key];
        }
    }

    return {
        reset: resetPages,
        expire: expire,
        deny: deny,
        revokePrivate: revokePrivate,
        allowPrivate: allowPrivate,
        setNotificationPolicy: setNotificationPolicy,
        allowApps: allowApps,
        cancelInactiveRefreshes: function() {
            for (const key of Object.keys(cache.jobs)) {
                const job = cache.jobs[key];
                if (Lua.truthy(job.refreshRequested)) {
                    let current = false;
                    forCurrent(key, function() { current = true; });
                    if (!current) delete job.refreshRequested;
                }
            }
        },
        setSmsAccess: setSmsAccess,
        invalidate: invalidateKind,
        read: readPage,
        hasJob: function() { return !Lua.isEmpty(cache.jobs); },
        hasCachedPage: function(command) {
            const entry = cache.entries[pageIdentity(command)];
            return entry != null && !Lua.truthy(entry.partial);
        },
        time: cacheTime,
        isIndex: threadIndex
    };
}
