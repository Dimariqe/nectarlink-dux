.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette

// Shared UI elements; no HTTP, credentials or independent phone state.
// panel.luau owns model; only explicit click handlers call send.
// The manifest specifies the outer size. Noctalia adds its own panel padding.
var geometry = {
    panelWidth: 1104, panelHeight: 560, hostPadding: 16, framePadding: 4,
    gap: 10, navigationWidth: 52, activityWidth: 352
};
geometry.frameWidth = geometry.panelWidth - 2 * geometry.hostPadding;
geometry.frameHeight = geometry.panelHeight - 2 * geometry.hostPadding;
geometry.bodyWidth = geometry.frameWidth - 2 * geometry.framePadding;
geometry.bodyHeight = geometry.frameHeight - 2 * geometry.framePadding;

// Photos keep a separate pager; apps fit it in the search toolbar.
var page = {
    padding: 10, gap: 8, heading: 48, toolbar: 40, pager: 32, notice: 16,
    callRow: 54, itemGap: 6,
    limits: { messages: 7, thread: 6, calls: 6, photos: 8, deck: 192 }
};
page.body = geometry.bodyHeight - 2 * page.padding - page.heading - page.gap;
page.gallery = page.body - page.toolbar - page.notice - page.pager - 4 * page.gap;
page.appGrid = page.body - page.toolbar - page.notice - 2 * page.gap;
geometry.page = page;

geometry.contentWidth = function(navigation) {
    return geometry.bodyWidth - (Lua.truthy(navigation) ? geometry.navigationWidth + geometry.gap : 0);
};

geometry.appsLayout = function() {
    const names = Env.noctalia.getConfig("apps_display") !== "icons";
    const minWidth = names ? 99 : 50, height = names ? 88 : 56;
    const width = geometry.contentWidth(Env.noctalia.getConfig("panel_navigation") !== false) - 2 * page.padding;
    const gap = page.itemGap;
    const columns = Math.floor((width + gap) / (minWidth + gap));
    const rows = Math.floor((page.appGrid + gap) / (height + gap));
    const cellWidth = Math.floor((width - (columns - 1) * gap) / columns);
    return {
        names: names, width: cellWidth, height: height, columns: columns, rows: rows,
        limit: Math.min(96, columns * rows), gap: (width - columns * cellWidth) / (columns - 1)
    };
};

var layout = geometry;

function create() {
    // Display fixed error codes, never HTTP bodies, credentials or OS errors.
    const failures = {
        auth_changed: [Env.noctalia.tr("errors.auth_changed.title"), Env.noctalia.tr("errors.auth_changed.body")],
        credentials_missing: [Env.noctalia.tr("errors.credentials_missing.title"), Env.noctalia.tr("errors.credentials_missing.body")],
        credentials_invalid: [Env.noctalia.tr("errors.credentials_invalid.title"), Env.noctalia.tr("errors.credentials_invalid.body")],
        loopback_proxy: [Env.noctalia.tr("errors.loopback_proxy.title"), Env.noctalia.tr("errors.loopback_proxy.body")],
        api_unavailable: [Env.noctalia.tr("errors.api_unavailable.title"), Env.noctalia.tr("errors.api_unavailable.body")],
        unauthorized: [Env.noctalia.tr("errors.unauthorized.title"), Env.noctalia.tr("errors.unauthorized.body")],
        unsupported: [Env.noctalia.tr("errors.unsupported.title"), Env.noctalia.tr("errors.unsupported.body")],
        invalid_response: [Env.noctalia.tr("errors.invalid_response.title"), Env.noctalia.tr("errors.invalid_response.body")],
        permission: [Env.noctalia.tr("errors.permission.title"), Env.noctalia.tr("errors.permission.body")],
        private_api_disabled: [Env.noctalia.tr("errors.permission.title"), Env.noctalia.tr("errors.private_api_disabled.body")],
        sms_unavailable: [Env.noctalia.tr("messages.sms_not_loaded"), Env.noctalia.tr("errors.sms_unavailable.body")],
        local_chats_unavailable: [Env.noctalia.tr("messages.local_chats_not_loaded"), Env.noctalia.tr("errors.local_chats_unavailable.body")],
        photo_details_unavailable: [Env.noctalia.tr("errors.photo_details_unavailable.title"), Env.noctalia.tr("errors.photo_details_unavailable.body")],
        phone_offline: [Env.noctalia.tr("common.disconnected"), Env.noctalia.tr("errors.phone_offline.body")],
        timeout: [Env.noctalia.tr("errors.timeout.title"), Env.noctalia.tr("errors.timeout.body")],
        request_failed: [Env.noctalia.tr("errors.request_failed.title"), Env.noctalia.tr("errors.request_failed.body")]
    };
    for (const code of ["apps_elevated", "feature_toggle_disabled", "feature_unsupported",
                       "feature_update_phone", "feature_update_desktop", "chat_unavailable", "sms_denied"]) {
        const key = "errors." + code;
        failures[code] = [Env.noctalia.tr(key + ".title"), Env.noctalia.tr(key + ".body")];
    }
    function failure(code) {
        const info = Lua.or_(failures[code], failures.request_failed);
        return [info[0], info[1]];
    }
    const titles = {
        home: Env.noctalia.tr("pages.home"), messages: Env.noctalia.tr("pages.messages"),
        calls: Env.noctalia.tr("pages.calls"), photos: Env.noctalia.tr("pages.photos"),
        apps: Env.noctalia.tr("pages.apps"), deck: Env.noctalia.tr("pages.deck"),
        guide: Env.noctalia.tr("pages.guide")
    };
    const directions = {
        incoming: Env.noctalia.tr("calls.incoming"), outgoing: Env.noctalia.tr("calls.outgoing"),
        missed: Env.noctalia.tr("calls.missed"), rejected: Env.noctalia.tr("calls.rejected"),
        ringing: Env.noctalia.tr("calls.ringing"), active: Env.noctalia.tr("calls.active")
    };
    const deckLabels = {
        "Play / pause": Env.noctalia.tr("deck.play_pause"), Previous: Env.noctalia.tr("deck.previous"),
        Next: Env.noctalia.tr("deck.next"), "Volume up": Env.noctalia.tr("deck.volume_up"),
        "Volume down": Env.noctalia.tr("deck.volume_down")
    };
    const deckGlyphs = {
        media_play_pause: "player-play", media_next: "player-skip-forward", media_previous: "player-skip-back",
        volume_up: "volume", volume_down: "volume-2", lock_pc: "lock", run_command: "terminal", launch_app: "apps"
    };
    function activeSession(session, kind) {
        const state = Lua.truthy(session) ? session[kind] : null;
        return Lua.isString(state) && state !== "off" && state !== "ended";
    }
    function setting(key) { return Env.noctalia.getConfig(key) !== false; }
    function appTileFill(hovered) {
        return Lua.truthy(hovered) ? "primary/0.16" : Palette.color("raised", 0.72);
    }
    function preview(text, limit) {
        text = Lua.isString(text) ? text : "";
        // Bound the work before normalization so a clipboard-sized title cannot
        // exhaust the panel's callback budget.
        const maxBytes = 1024;
        const clipped = text.length > maxBytes;
        // shortcut: clip UTF-16 code units rather than UTF-8 bytes, use byte-aware clipping if exact limits become necessary.
        if (clipped) {
            let end = maxBytes;
            if (/[\uD800-\uDBFF]/.test(text.charAt(end - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(end))) end--;
            text = text.slice(0, end);
        }
        text = text.replace(/[\u0085\u2028\u2029\x00-\x1f\x7f\s]+/g, " ").trim();
        const points = Lua.codePoints(text);
        if (points.length >= limit) return points.slice(0, limit).join("") + "…";
        return clipped ? text + "…" : text;
    }
    function label(text, size, color, bold, width) {
        return Env.ui.label({
            text: preview(text, 96), height: Math.ceil(Lua.or_(size, 12) * 1.4),
            fontFamily: "sans-serif", fontSize: Lua.or_(size, 12), color: Lua.or_(color, "on_surface"),
            fontWeight: Lua.truthy(bold) ? "bold" : null, maxLines: 1, maxWidth: Lua.or_(width, 244)
        });
    }
    function smallButton(text, callback, enabled) {
        return Env.ui.button({
            text: text, controlSize: "sm", height: 32, fontSize: 11, variant: "ghost",
            enabled: enabled !== false, onClick: enabled !== false ? Lua.or_(callback, null) : null
        });
    }
    function iconBadge(glyph, side, color, fill, glyphSize) {
        return Env.ui.column({
            width: side, height: side, radius: 9, align: "center", justify: "center",
            fill: Lua.or_(fill, "primary/0.12")
        }, [Env.ui.glyph({name: glyph, size: Lua.or_(glyphSize, 19), color: Lua.or_(color, "primary")})]);
    }
    function pageSteps(index, back, nextPage, canBack, canNext, key, prefix) {
        return Env.ui.row({
            key: Lua.or_(key, "page-pagination"), width: 104, height: page.pager, gap: 4,
            align: "center", fill: Palette.color("raised", 0.72), radius: 9
        }, [
            Env.ui.button({
                key: Lua.truthy(prefix) ? prefix + "-prev" : "pager-prev", glyph: "chevron-left",
                width: 32, height: 32, variant: "ghost", tooltip: Env.noctalia.tr("common.previous_page"),
                enabled: canBack, onClick: Lua.truthy(canBack) ? Lua.or_(back, null) : null
            }),
            Env.ui.column({
                key: Lua.truthy(prefix) ? prefix + "-number" : "page-number",
                width: 32, height: 28, align: "center", justify: "center"
            }, [label(String(index), 12, "on_surface", true, 32)]),
            Env.ui.button({
                key: Lua.truthy(prefix) ? prefix + "-next" : "pager-next", glyph: "chevron-right",
                width: 32, height: 32, variant: "ghost", tooltip: Env.noctalia.tr("common.next_page"),
                enabled: canNext, onClick: Lua.truthy(canNext) ? Lua.or_(nextPage, null) : null
            })
        ]);
    }
    function pageNote(title, text, glyph, width, height, tone, key) {
        const textWidth = width - 82;
        return Env.ui.row({
            key: key, width: width, height: height, gap: 12, padding: 14, radius: 12,
            align: "center", fill: Palette.color("raised", 0.72)
        }, [
            iconBadge(glyph, 42, tone, tone === "error" ? "error/0.14" : null, 22),
            Env.ui.column({width: textWidth, gap: 5}, [
                label(title, 15, "on_surface", true, textWidth),
                Env.ui.label({
                    text: text, fontFamily: "sans-serif", fontSize: 12, maxLines: 3,
                    maxWidth: textWidth, color: "on_surface_variant"
                })
            ])
        ]);
    }
    function badge(text, glyph, width) {
        return Env.ui.row({
            gap: 4, align: "center", paddingH: 6, paddingV: 3, radius: 10, fill: Palette.color("raised")
        }, [
            Env.ui.glyph({name: glyph, size: 14, color: "on_surface_variant"}),
            label(text, 11, "on_surface_variant", false, Lua.or_(width, 244) - 30)
        ]);
    }
    return {
        activeSession: activeSession, setting: setting, appsLayout: geometry.appsLayout,
        appTileFill: appTileFill, preview: preview, label: label, smallButton: smallButton,
        pageSteps: pageSteps, pageNote: pageNote, iconBadge: iconBadge, failure: failure,
        badge: badge, titles: titles, directions: directions, deckLabels: deckLabels, deckGlyphs: deckGlyphs
    };
}
