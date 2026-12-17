.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette

// The controls reflect the selected phone. Unknown state is not treated as off.
var gap = 6, padding = 10;
var chipDefinitions = [
    {id: "dnd", title: "controls.dnd", icon: "moon"},
    {id: "flashlight", title: "controls.flashlight", icon: "bolt"},
    {id: "wifi", title: "controls.wifi", icon: "wifi"},
    {id: "bluetooth", title: "controls.bluetooth", icon: "bluetooth"},
    {id: "hotspot", title: "controls.hotspot", icon: "world"}
];
var ringerDefinitions = [
    {id: "ring", title: "controls.ring", icon: "volume", width: 72},
    {id: "vibrate", title: "controls.vibrate", icon: "device-mobile-vibration", width: 104},
    {id: "silent", title: "common.silent", icon: "volume-off", width: 96}
];
var sessionDefinitions = [
    {id: "pc_audio", title: "sessions.pc_audio_short", hint: "sessions.pc_audio_caption", icon: "speakerphone"},
    {id: "watch", title: "sessions.watch_short", hint: "sessions.watch_caption", icon: "device-tv"},
    {id: "phone_audio", title: "sessions.phone_audio_short", hint: "sessions.phone_audio_caption", icon: "headphones"}
];
var phaseKeys = {
    preparing: "sessions.preparing", asking: "sessions.asking", watching: "sessions.watching",
    playing: "sessions.playing", enabled: "sessions.enabled"
};
function splitWidth(width, count, index) {
    const available = width - gap * (count - 1);
    return Math.floor(available / count) + (index + 1 <= available % count ? 1 : 0);
}
function create(model, components, actions) {
    const label = components.label, send = actions.send, render = actions.render;
    function phoneState(phone) {
        const controls = Lua.truthy(phone) ? phone.controls : null;
        return [
            Lua.truthy(controls) ? Lua.or_(controls.state, {}) : {},
            Lua.truthy(controls) ? Lua.or_(controls.allowed, {}) : {}, controls
        ];
    }
    function ringerButtons(phone, online) {
        const [state, allowed] = phoneState(phone);
        const mode = state.ringer;
        const known = mode === "ring" || mode === "vibrate" || mode === "silent";
        const enabled = Lua.truthy(online) && allowed.ringer === true && known && !actions.actionBusy("control")[0];
        const dispatch = actions.bindAction("control", Lua.truthy(phone) ? phone.id : null), buttons = [];
        let width = 6 + (ringerDefinitions.length - 1) * 5;
        for (let i = 0; i < ringerDefinitions.length; i++) {
            const def = ringerDefinitions[i], id = def.id, title = Env.noctalia.tr(def.title);
            buttons[i] = Env.ui.button({
                key: "ringer-" + id, text: title, glyph: def.icon, glyphSize: 13, width: def.width,
                height: 30, fontSize: 10, variant: known && mode === id ? "primary" : "ghost", enabled: enabled,
                tooltip: !Lua.truthy(online) ? Env.noctalia.tr("common.phone_offline")
                    : !Lua.truthy(allowed.ringer) ? Env.noctalia.tr("controls.permission")
                    : !known ? Env.noctalia.tr("controls.unknown") : title,
                onClick: enabled ? function() {
                    if (mode !== id) dispatch({id: "ringer", mode: id});
                } : null
            });
            width += def.width;
        }
        return Env.ui.row({
            key: "ringer-controls", width: width, height: 36, padding: 3, gap: 5, radius: 9,
            align: "center", fill: Palette.color("raised", 0.72)
        }, buttons);
    }
    function sessionRow(phone, online, width) {
        const states = model.snapshot.sessions;
        const session = Lua.truthy(phone) && Lua.truthy(states) ? states[phone.id] : null, cards = [];
        for (let i = 0; i < sessionDefinitions.length; i++) {
            const def = sessionDefinitions[i], kind = def.id;
            const cardWidth = splitWidth(width, sessionDefinitions.length, i);
            const active = components.activeSession(session, kind);
            const enabled = !Lua.truthy(model.snapshot.sessionBusy) && Lua.truthy(session)
                && Lua.or_(active, Lua.truthy(online) && Lua.truthy(session.allowed) ? session.allowed[kind] : null) === true;
            const phase = active ? phaseKeys[session[kind]] : null;
            const caption = Env.noctalia.tr(Lua.or_(phase, enabled ? def.hint : "sessions.unavailable"));
            // Reserve the native toggle's full width before measuring the text.
            const textWidth = cardWidth - 80;
            cards[i] = Env.ui.row({
                key: "session-row-" + kind, width: cardWidth, height: 46, gap: 5, padding: 6,
                radius: 9, align: "center", fill: Palette.color("raised", 0.62),
                tooltip: Env.noctalia.tr(kind === "watch" ? "sessions.watch_hint" : "sessions.control_hint")
            }, [
                Env.ui.glyph({name: def.icon, size: 18, color: active ? "primary" : "on_surface_variant"}),
                Env.ui.column({width: textWidth, gap: 1, justify: "center", align: "start"}, [
                    label(Env.noctalia.tr(def.title), 10, "on_surface", true, textWidth),
                    label(caption, 9, "on_surface_variant", false, textWidth)
                ]),
                Env.ui.toggle({
                    key: "session-" + kind, checked: active, enabled: enabled === true, width: 40, height: 18,
                    onChange: function(value) {
                        if (enabled) send("session", phone.id, {kind: kind, on: value === "true" || value === true});
                    }
                })
            ]);
        }
        return Env.ui.row({key: "session-strip", width: width, height: 46, gap: gap}, cards);
    }
    function chipRow(phone, online, width) {
        const [state, allowed, controls] = phoneState(phone);
        const dispatch = actions.bindAction("control", Lua.truthy(phone) ? phone.id : null);
        const busy = actions.actionBusy("control")[0], scope = model.actionScope, chips = [];
        for (let i = 0; i < chipDefinitions.length; i++) {
            const def = chipDefinitions[i], id = def.id, title = Env.noctalia.tr(def.title);
            const active = state[id] === true, known = Lua.isBool(state[id]);
            const enabled = Lua.truthy(online) && !busy && allowed[id] === true && (known || id === "hotspot");
            const reason = !Lua.truthy(online) ? Env.noctalia.tr("common.phone_offline")
                : !Lua.truthy(controls) ? Env.noctalia.tr("controls.update_required")
                : !Lua.truthy(allowed[id]) ? Env.noctalia.tr("controls.permission")
                : busy ? Env.noctalia.tr("common.sending")
                : id === "hotspot" ? Env.noctalia.tr("controls.hotspot_hint")
                : id === "wifi" && active ? Env.noctalia.tr("controls.wifi_off_hint")
                : !known ? Env.noctalia.tr("controls.unknown") : title;
            const chipWidth = splitWidth(width, chipDefinitions.length, i);
            chips[i] = Env.ui.row({
                key: "control-" + id, width: chipWidth, height: 34, gap: 6, paddingH: 6,
                radius: 9, align: "center", justify: "center", opacity: enabled ? 1 : 0.5,
                fill: active ? "primary/0.20" : Palette.color("raised", 0.62), tooltip: reason,
                onClick: enabled ? function() {
                    if (id === "hotspot") {
                        if (!Lua.truthy(model.opened) || model.selected !== phone.id || model.actionScope !== scope
                                || actions.actionBusy("control")[0]) return;
                        model.hotspotMenu = phone.id;
                        render();
                    } else {
                        const payload = {id: id, on: !active};
                        if (id === "wifi" && active) payload.confirm_disconnect = true;
                        dispatch(payload);
                    }
                } : null
            }, [
                Env.ui.glyph({name: def.icon, size: 16, color: active ? "primary" : "on_surface_variant"}),
                label(title, 10, active ? "primary" : "on_surface_variant", false, chipWidth - 34)
            ]);
        }
        return Env.ui.row({key: "phone-switches", width: width, height: 34, gap: gap}, chips);
    }
    function hotspotChoices(phone, online, width) {
        if (!Lua.truthy(phone)) return null;
        const [, allowed] = phoneState(phone);
        const row = {key: "hotspot-choices", width: width, height: 46, gap: gap, align: "center"};
        if (model.hotspotMenu === phone.id) {
            const buttons = [
                label(Env.noctalia.tr("controls.hotspot"), 11, "on_surface", true, width - 176),
                Env.ui.spacer({flexGrow: 1})
            ];
            const enabled = Lua.truthy(online) && allowed.hotspot === true && !actions.actionBusy("control")[0];
            const dispatch = actions.bindAction("control", phone.id);
            for (const on of [true, false]) {
                buttons.push(Env.ui.button({
                    key: on ? "hotspot-on" : "hotspot-off", text: Env.noctalia.tr(on ? "controls.on" : "controls.off"),
                    controlSize: "sm", variant: "secondary", enabled: enabled,
                    onClick: enabled ? function() {
                        if (model.hotspotMenu === phone.id) dispatch({id: "hotspot", on: on});
                    } : null
                }));
            }
            buttons.push(components.smallButton(Env.noctalia.tr("common.cancel"), function() {
                model.hotspotMenu = null;
                render();
            }));
            return Env.ui.row(row, buttons);
        }
        return null;
    }
    function controlsCard(phone, online, width, height, settingsButton) {
        const innerWidth = width - 2 * padding, ringer = ringerButtons(phone, online);
        const titleWidth = innerWidth - 20 - ringer.props.width - 30 - 4 * gap
            - (Lua.truthy(settingsButton) ? 36 + gap : 0);
        const heading = [
            Env.ui.glyph({name: "volume", size: 20, color: "on_surface"}),
            label(Env.noctalia.tr("controls.sound_title"), 14, "on_surface", true, titleWidth),
            Env.ui.spacer({flexGrow: 1}), ringer,
            Env.ui.button({
                glyph: "external-link", width: 30, height: 30, variant: "ghost",
                tooltip: Env.noctalia.tr("common.open_app"), onClick: function() { send("open"); }
            })
        ];
        if (Lua.truthy(settingsButton)) heading.push(settingsButton);
        const choices = hotspotChoices(phone, online, innerWidth);
        // The hotspot picker uses the session row's slot to preserve the layout.
        return Env.ui.column({
            key: "phone-controls", width: width, height: height, padding: padding, gap: gap,
            radius: 14, justify: "space_between", fill: Palette.color("card")
        }, [
            Env.ui.row({width: innerWidth, height: 36, gap: gap, align: "center"}, heading),
            Env.ui.box({width: innerWidth, height: 1, fill: Palette.color("muted_border", 0.4)}),
            Lua.truthy(choices) ? choices : sessionRow(phone, online, innerWidth),
            chipRow(phone, online, innerWidth)
        ]);
    }
    return {render: controlsCard};
}
