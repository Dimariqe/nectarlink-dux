.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette

// First-run guidance for installing and connecting Desktop.
var setupReasons = {
    credentials_missing: true, credentials_invalid: true, loopback_proxy: true, api_unavailable: true,
    unauthorized: true, auth_changed: true, unsupported: true, invalid_response: true, permission: true, timeout: true
};

function render(context, height, model, components, actions, settingsButton) {
    const width = context.width, innerWidth = width - 32;
    let reason = Lua.truthy(context.ready) ? "no_devices" : Lua.or_(model.snapshot.error, "api_unavailable");
    if (reason !== "no_devices" && !Lua.truthy(setupReasons[reason])) reason = "api_unavailable";
    function button(text, action, key) {
        return Env.ui.button({
            key: key, text: Env.noctalia.tr(text), controlSize: "sm", height: 32, fontSize: 11,
            variant: "ghost", onClick: function() { actions.send(action); }
        });
    }
    const buttons = [
        button("setup.instructions", "open_releases", "help-releases"),
        button("setup.open", "open"), button("setup.check", "refresh")
    ];
    if (Lua.truthy(settingsButton)) buttons.push(settingsButton);
    const rows = [
        components.label(Env.noctalia.tr("setup.title"), 18, "on_surface", true, innerWidth),
        Env.ui.label({
            text: Env.noctalia.tr("setup.intro"), fontSize: 12, maxWidth: innerWidth,
            maxLines: 2, height: 36, color: "on_surface_variant"
        })
    ];
    for (const key of ["install", "api", "pair"]) {
        rows.push(Env.ui.label({
            text: Env.noctalia.tr("setup." + key), fontSize: 13, maxWidth: innerWidth, maxLines: 2, height: 30
        }));
    }
    rows.push(Env.ui.label({
        key: "setup-status", text: Env.noctalia.tr("setup." + reason), fontSize: 12,
        color: "primary", maxWidth: innerWidth, maxLines: 2, height: 38
    }));
    if (!Lua.truthy(context.ready)) {
        const [title, detail] = components.failure(Lua.or_(model.snapshot.error, "api_unavailable"));
        rows.push(Env.ui.row({tooltip: detail}, [
            Env.ui.label({
                key: "connection-error", text: title, fontSize: 10, color: "on_surface_variant",
                maxWidth: innerWidth, maxLines: 1
            })
        ]));
    }
    rows.push(Env.ui.spacer({flexGrow: 1}));
    rows.push(Env.ui.row({gap: 8, height: 36, align: "center"}, buttons));
    return Env.ui.column({
        key: "connection-setup", width: width, height: height, padding: 16, gap: 6,
        radius: 14, fill: Palette.color("card")
    }, rows);
}
