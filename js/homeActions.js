.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "sharing.js" as Sharing

// Action tiles and the remote typing form share the same explicit command path.
var primaryHeight = 100, secondaryHeight = 62, typingHeight = 86;
var gap = 8, padding = 10;

function tile(spec, width, compact, model, components, actions) {
    const accent = Lua.truthy(spec.active) || (Lua.truthy(spec.enabled) && (Lua.truthy(spec.primary) || model.hovered === spec.key));
    const props = {
        key: spec.key, width: width, height: Lua.truthy(compact) ? secondaryHeight : primaryHeight,
        padding: padding, gap: Lua.truthy(compact) ? 10 : 4, align: Lua.truthy(compact) ? "center" : "start",
        justify: Lua.truthy(compact) ? "start" : "center", radius: 12,
        fill: accent ? "primary/0.16" : Palette.color("card"),
        border: Lua.truthy(spec.active) ? "primary/0.65" : Palette.color("muted_border", 0.32),
        borderWidth: 1, opacity: Lua.truthy(spec.enabled) ? 1 : 0.55, tooltip: Lua.or_(spec.tooltip, spec.title),
        onHover: Lua.truthy(spec.enabled) ? "onTileHover" : null,
        onClick: Lua.truthy(spec.enabled) ? Lua.or_(spec.onClick, function() {
            actions.send(spec.command, spec.device, spec.value);
        }) : null
    };
    const icon = Env.ui.glyph({name: spec.icon, size: Lua.truthy(compact) ? 23 : 25, color: accent ? "primary" : "on_surface"});
    const textWidth = width - 2 * padding - (Lua.truthy(compact) ? 33 : 0);
    const title = components.label(spec.title, 13, "on_surface", true, textWidth);
    const caption = components.label(spec.caption, 10, "on_surface_variant", false, textWidth);
    if (Lua.truthy(compact)) {
        return Env.ui.row(props, [
            icon, Env.ui.column({width: textWidth, gap: 2, align: "start", justify: "center"}, [title, caption])
        ]);
    }
    return Env.ui.column(props, [icon, title, caption]);
}
function tileRow(key, specs, width, compact, model, components, actions) {
    const usable = width - (specs.length - 1) * gap;
    const base = Math.floor(usable / specs.length), extra = usable % specs.length, tiles = [];
    // Distribute leftover pixels so the card edges align with the device card.
    for (let i = 0; i < specs.length; i++)
        tiles[i] = tile(specs[i], base + (i + 1 <= extra ? 1 : 0), compact, model, components, actions);
    return Env.ui.row({key: key, width: width, height: Lua.truthy(compact) ? secondaryHeight : primaryHeight, gap: gap}, tiles);
}
function typingForm(width, model, actions) {
    const id = model.selected;
    function submit() {
        if (!Lua.truthy(model.snapshot.typeBusy) && Lua.truthy(model.drafts[id]) && model.drafts[id] !== "") {
            model.sentDrafts[id] = model.drafts[id];
            actions.send("type_text", id, model.drafts[id]);
        }
    }
    return Env.ui.column({
        key: "typing-form", width: width, height: typingHeight, gap: 5, padding: 8, radius: 12, fill: Palette.color("card")
    }, [
        Env.ui.row({gap: 6, height: 32, align: "center"}, [
            Env.ui.input({
                key: "draft-" + id + "-" + String(Lua.or_(model.draftRevisions[id], 0)),
                value: Lua.or_(model.drafts[id], ""), placeholder: Env.noctalia.tr("home.type_placeholder"),
                controlSize: "sm", flexGrow: 1, enabled: !Lua.truthy(model.snapshot.typeBusy),
                onChange: function(value) { model.drafts[id] = value; actions.render(); }, onSubmit: submit
            }),
            Env.ui.button({
                text: Env.noctalia.tr(Lua.truthy(model.snapshot.typeBusy) ? "common.sending" : "common.send"),
                controlSize: "sm", variant: "secondary",
                enabled: !Lua.truthy(model.snapshot.typeBusy) && Lua.or_(model.drafts[id], "") !== "", onClick: submit
            }),
            Env.ui.button({
                text: Env.noctalia.tr("common.clear"), controlSize: "sm", variant: "ghost",
                enabled: !Lua.truthy(model.snapshot.typeBusy),
                onClick: function() {
                    model.drafts[id] = "";
                    model.draftRevisions[id] = Lua.or_(model.draftRevisions[id], 0) + 1;
                    actions.render();
                }
            }),
            Env.ui.button({
                text: Env.noctalia.tr("home.stop_typing"), controlSize: "sm", variant: "ghost",
                enabled: !Lua.truthy(model.snapshot.sessionBusy),
                onClick: function() { actions.send("session", id, {kind: "keyboard", on: false}); }
            })
        ]),
        Env.ui.label({
            text: Env.noctalia.tr("home.transport_only"), maxWidth: width - 16, fontSize: 10,
            color: "on_surface_variant", visible: !Lua.truthy(model.snapshot.typeBusy)
                && model.snapshot.typeDeliveryDevice === id && model.drafts[id] === model.sentDrafts[id],
            maxLines: 2
        })
    ]);
}
function render(context, width, model, components, actions) {
    const phone = context.phone, online = context.online, snapshot = model.snapshot, id = model.selected;
    const screen = components.activeSession(context.session, "screen"), webcam = components.activeSession(context.session, "webcam");
    const ringing = Lua.truthy(phone) && phone.ringing === true;
    const ringKnown = Lua.truthy(snapshot.extendedApi) && Lua.truthy(phone) && Lua.isBool(phone.ringing);
    const transferBusy = actions.actionBusy("transfer")[0];
    const transfer = Lua.truthy(online) && !Lua.truthy(transferBusy) && Sharing.recipient(snapshot.devices, id, snapshot.extendedApi) != null;
    const share = actions.bindAction("transfer", id);
    const target = {name: Lua.truthy(phone) ? Lua.or_(Sharing.name(snapshot.devices, phone), "") : ""};
    const openApp = Lua.truthy(snapshot.extendedApi) && Lua.truthy(snapshot.filePickerUnavailable);
    const transferReason = !Lua.truthy(online) ? context.unavailable : Lua.truthy(transferBusy) ? Env.noctalia.tr("home.waiting")
        : Env.noctalia.tr(Lua.truthy(snapshot.extendedApi) ? "notifications.no_device" : "home.select_recipient");
    const typingHint = !Lua.truthy(online) ? context.unavailable
        : !Lua.truthy(snapshot.extendedApi) ? Env.noctalia.tr("home.update_app")
        : Lua.truthy(snapshot.sessionBusy) ? Env.noctalia.tr("home.waiting")
        : !Lua.truthy(context.session) ? Env.noctalia.tr("controls.unknown")
        : !Lua.truthy(context.canSession("keyboard")) ? Env.noctalia.tr("home.typing_unavailable")
        : Env.noctalia.tr("home.typing_hint");
    const ringReason = !Lua.truthy(online) ? context.unavailable
        : Lua.truthy(snapshot.ringBusy) ? Env.noctalia.tr("home.waiting")
        : !ringKnown ? Env.noctalia.tr("home.update_app") : false;
    const ringTitle = Lua.truthy(snapshot.ringBusy) ? Env.noctalia.tr("common.sending")
        : Env.noctalia.tr(ringing ? "home.stop_ring" : "home.find_phone");
    const primary = tileRow("primary-actions", [
        {
            key: "screen", icon: "devices-pc", command: "session",
            title: Env.noctalia.tr(screen ? "home.stop_screen" : "home.screen"),
            caption: Env.noctalia.tr("home.screen_caption"), tooltip: Env.noctalia.tr("home.screen_hint"),
            enabled: context.canSession("screen"), device: id, value: {kind: "screen", on: !screen}, active: screen, primary: true
        },
        {
            key: "files", icon: "folder", onClick: function() { share({action: openApp ? "open" : "files"}); },
            title: Env.noctalia.tr(openApp ? "common.open_app" : "home.files"),
            caption: Env.noctalia.tr(openApp ? "home.files_choose_recipient" : "home.files_caption"),
            tooltip: transfer ? (openApp ? Env.noctalia.tr("home.files_fallback")
                : Env.noctalia.tr(Lua.truthy(snapshot.extendedApi) ? "home.files_target" : "home.files_hint", target)) : transferReason,
            enabled: transfer
        },
        {
            key: "clipboard", icon: "clipboard", onClick: function() { share({action: "clipboard"}); },
            title: Env.noctalia.tr("home.clipboard"), caption: Env.noctalia.tr("home.clipboard_caption"),
            tooltip: transfer ? Env.noctalia.tr(Lua.truthy(snapshot.extendedApi) ? "home.clipboard_target" : "home.clipboard_hint", target)
                : transferReason, enabled: transfer
        },
        {
            key: "ring", icon: ringing ? "player-stop" : "target", command: "ring",
            title: ringTitle, caption: Env.noctalia.tr("home.ring_caption"), tooltip: ringReason,
            enabled: Lua.truthy(online) && ringKnown && !Lua.truthy(snapshot.ringBusy), device: id, value: !ringing, active: ringing
        }
    ], width, false, model, components, actions);
    if (components.activeSession(context.session, "keyboard"))
        return [primary, typingForm(width, model, actions), primaryHeight + typingHeight];
    const secondary = tileRow("secondary-actions", [
        {
            key: "camera", icon: "camera", command: "camera", device: id,
            title: Env.noctalia.tr(Lua.truthy(snapshot.cameraBusy) ? "common.starting" : "home.camera"),
            caption: Env.noctalia.tr("home.camera_caption"),
            tooltip: !Lua.truthy(online) ? context.unavailable
                : Env.noctalia.tr(Lua.truthy(snapshot.extendedApi) ? "home.camera_hint" : "home.update_app"),
            enabled: Lua.truthy(online) && Lua.truthy(snapshot.extendedApi) && !Lua.truthy(snapshot.cameraBusy)
        },
        {
            key: "webcam", icon: "video", command: "session",
            title: Env.noctalia.tr(webcam ? "home.stop_webcam" : "home.webcam"),
            caption: Env.noctalia.tr("home.webcam_caption"), tooltip: Env.noctalia.tr("home.webcam_hint"),
            enabled: context.canSession("webcam"), device: id, value: {kind: "webcam", on: !webcam}, active: webcam
        },
        {
            key: "typing", icon: "keyboard", command: "session", title: Env.noctalia.tr("home.typing"),
            caption: Env.noctalia.tr("home.typing_caption"), tooltip: typingHint, enabled: context.canSession("keyboard"),
            device: id, value: {kind: "keyboard", on: true}
        }
    ], width, true, model, components, actions);
    return [primary, secondary, primaryHeight + secondaryHeight];
}
