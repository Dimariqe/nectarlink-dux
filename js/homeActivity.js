.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette

// Compact projections of the selected phone's notification and timeline feeds.
var pad = 10, gap = 6, headerHeight = 30, rowHeight = 62, rowLimit = 3;
var eventIcons = {clipboard: "clipboard", file: "file", photo: "photo", link: "link", notification: "bell", mirror: "devices-pc"};

function timeLabel(timestamp, label, milliseconds) {
    if (Lua.truthy(Env.noctalia.formatTime) && Lua.isNumber(timestamp)) {
        const seconds = Lua.truthy(milliseconds) ? timestamp / 1000 : timestamp;
        if (seconds > 0 && seconds < 253402300800)
            return label(Env.noctalia.formatTime("%H:%M", Math.floor(seconds)), 10, "on_surface_variant", false, 43);
    }
    return null;
}
function cardHeader(spec, width, label, actions) {
    return Env.ui.row({
        key: spec.key + "-header", width: width, height: headerHeight, gap: 7, align: "center"
    }, [
        Env.ui.glyph({name: spec.icon, size: 19, color: "on_surface"}),
        label(spec.heading, 15, "on_surface", true, width - 99),
        Env.ui.spacer({flexGrow: 1}),
        Env.ui.row({
            key: spec.key + "-more", width: 66, height: 26, gap: 4, align: "center", justify: "end",
            tooltip: Env.noctalia.tr(spec.hint), onClick: function() { actions.send(spec.command); }
        }, [
            label(Env.noctalia.tr("common.all"), 11, "primary", true, 42),
            Env.ui.glyph({name: "arrow-up-right", size: 15, color: "primary"})
        ])
    ]);
}
function notificationRow(item, width, components) {
    let app = components.preview(item.appName, 40);
    if (app === "") app = Env.noctalia.tr("common.phone");
    const titleWidth = width - 72, title = components.preview(item.title, 60);
    const source = [
        components.label(app, 10, "primary", false, titleWidth - 52), Env.ui.spacer({flexGrow: 1})
    ];
    const time = timeLabel(item.timestamp, components.label, true);
    if (Lua.truthy(time)) source.push(time);
    // The API does not supply notification icon files. Use an app initial instead
    // of hardcoded brand colors or unrelated imagery.
    const initial = Lua.or_(Lua.codePoints(app)[0], "").toUpperCase();
    return Env.ui.row({
        key: "notice-" + (item.key == null ? "nil" : String(item.key)), width: width, height: rowHeight,
        gap: 9, padding: 8, radius: 10, align: "center", fill: Palette.color("raised", 0.72)
    }, [
        Env.ui.box({width: 6, height: 6, radius: 3, fill: "primary"}),
        Env.ui.column({
            width: 32, height: 32, radius: 9, align: "center", justify: "center", fill: "primary/0.16"
        }, [components.label(initial, 14, "primary", true, 26)]),
        Env.ui.column({width: titleWidth, gap: 1, align: "start", justify: "center"}, [
            Env.ui.row({width: titleWidth, height: 14, gap: 4, align: "center"}, source),
            components.label(title !== "" ? title : Env.noctalia.tr("home.notification"), 12, "on_surface", true, titleWidth),
            components.label(components.preview(item.text, 96), 10, "on_surface_variant", false, titleWidth)
        ])
    ]);
}
function timelineMarker(first, last) {
    function line(visible) {
        return Env.ui.box({width: 1, height: 27, fill: Lua.truthy(visible) ? "primary/0.36" : "transparent"});
    }
    return Env.ui.column({width: 12, height: rowHeight, gap: 0, align: "center"}, [
        line(!Lua.truthy(first)), Env.ui.box({width: 7, height: 7, radius: 4, fill: "primary"}), line(!Lua.truthy(last))
    ]);
}
function timelineRow(item, width, components, index, count) {
    const cardWidth = width - 18, textWidth = cardWidth - 56;
    const title = components.preview(item.title, 60);
    const direction = item.direction === "incoming" ? "home.received" : "home.sent";
    const time = timeLabel(item.timestamp, components.label);
    const heading = [
        components.label(title !== "" ? title : Env.noctalia.tr("home.event"),
            12, "on_surface", true, textWidth - (Lua.truthy(time) ? 52 : 0))
    ];
    if (Lua.truthy(time)) {
        heading[1] = Env.ui.spacer({flexGrow: 1});
        heading[2] = time;
    }
    return Env.ui.row({key: "event-" + (item.id == null ? "nil" : String(item.id)), width: width, height: rowHeight, gap: 6}, [
        timelineMarker(index === 0, index === count - 1),
        Env.ui.row({
            width: cardWidth, height: rowHeight, padding: 8, gap: 8, radius: 10,
            align: "center", fill: Palette.color("raised", 0.72)
        }, [
            Env.ui.column({
                width: 32, height: 32, radius: 16, align: "center", justify: "center", fill: "on_surface_variant/0.1"
            }, [Env.ui.glyph({name: Lua.or_(eventIcons[item.kind], "history"), size: 18, color: "on_surface_variant"})]),
            Env.ui.column({width: textWidth, gap: 3, align: "start", justify: "center"}, [
                Env.ui.row({width: textWidth, height: 17, gap: 4, align: "center"}, heading),
                components.label(Env.noctalia.tr(direction), 11, "on_surface_variant", false, textWidth)
            ])
        ])
    ]);
}
function activityCard(spec, width, height, phone, components, actions) {
    const innerWidth = width - 2 * pad, selected = [];
    let count = 0;
    if (Lua.truthy(phone) && spec.state === "ready") {
        for (const item of Lua.or_(spec.items, [])) {
            if (item.deviceId === phone.id) {
                count++;
                if (selected.length < rowLimit) selected.push(item);
            }
        }
    }
    spec.heading = Env.noctalia.tr(spec.headingKey, {count: count});
    const rows = [cardHeader(spec, innerWidth, components.label, actions)];
    for (let index = 0; index < selected.length; index++)
        rows.push(spec.row(selected[index], innerWidth, components, index, selected.length));
    if (selected.length === 0) {
        const state = spec.state;
        const message = state === "ready" ? spec.empty
            : (state === "offline" || state === "unsupported") ? spec.failed : spec.loading;
        rows.push(Env.ui.column({
            height: height - 2 * pad - headerHeight - gap, align: "center", justify: "center", gap: 6
        }, [
            Env.ui.glyph({name: spec.icon, size: 23, color: "on_surface_variant/0.55"}),
            components.label(Env.noctalia.tr(message), 12, "on_surface_variant", false, innerWidth)
        ]));
    }
    return Env.ui.column({
        key: spec.key, width: width, height: height, gap: gap, padding: pad, radius: 14, fill: Palette.color("card")
    }, rows);
}
function render(context, width, height, showNotifications, showTimeline, model, components, actions) {
    const snapshot = model.snapshot, cards = [];
    const split = Lua.truthy(showNotifications) && Lua.truthy(showTimeline);
    const cardHeight = split ? Math.floor((height - 8) / 2) : height;
    if (Lua.truthy(showNotifications)) {
        cards.push(activityCard({
            key: "notifications", icon: "bell", headingKey: "home.notifications",
            hint: "home.notifications_hint", command: "open",
            state: !Lua.truthy(context.ready) ? "offline" : snapshot.notificationsState,
            items: snapshot.notifications, row: notificationRow,
            empty: "home.no_notifications", failed: "home.notifications_failed", loading: "home.notifications_loading"
        }, width, cardHeight, context.phone, components, actions));
    }
    if (Lua.truthy(showTimeline)) {
        cards.push(activityCard({
            key: "timeline", icon: "history", headingKey: "home.timeline",
            hint: "home.open_timeline", command: "timeline",
            state: !Lua.truthy(context.ready) ? "offline" : snapshot.timelineState,
            items: snapshot.timeline, row: timelineRow,
            empty: "home.no_events", failed: "home.events_failed", loading: "home.events_loading"
        }, width, split ? height - cardHeight - 8 : height, context.phone, components, actions));
    }
    return Env.ui.column({key: "sidebar", width: width, height: height, gap: 8}, cards);
}
