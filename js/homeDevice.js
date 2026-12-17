.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "battery.js" as Battery
.import "sharing.js" as Sharing

// The device card displays only connection and battery data reported by NectarLink.
// The API reports only the platform id ("android"), not the OS version.
function platformName(phone) {
    const platform = Lua.truthy(phone) && typeof phone.platform === "string" ? phone.platform.trim() : "";
    if (platform === "") return Env.noctalia.tr("common.phone");
    const known = { android: "Android", ios: "iOS", ipados: "iPadOS" };
    return known[platform.toLowerCase()] || platform.charAt(0).toUpperCase() + platform.slice(1);
}

var height = 144;
var padding = 12, gap = 12;
var accentWidth = 4, previewWidth = 76, batteryWidth = 154;
var refreshWidth = 30;

function phonePreview(online) {
    return Env.ui.column({
        key: "phone-preview", width: previewWidth, height: 120, padding: 4, gap: 3, radius: 15,
        fill: Palette.color("raised"), border: Palette.color("muted_border"), borderWidth: 1,
        align: "center", opacity: Lua.truthy(online) ? 1 : 0.55
    }, [
        Env.ui.box({width: 9, height: 3, radius: 2, fill: "on_surface_variant/0.7"}),
        Env.ui.column({
            key: "phone-preview-screen", width: 66, height: 94, radius: 11,
            fill: "primary/0.08", align: "center", justify: "center"
        }, [Env.ui.glyph({name: "hexagon", size: 32, color: "primary"})]),
        Env.ui.box({width: 22, height: 2, radius: 1, fill: "on_surface_variant/0.72"})
    ]);
}

function render(context, width, model, components, actions) {
    const phone = context.phone, online = context.online, label = components.label;
    const battery = Lua.truthy(phone) ? phone.battery : null;
    let level = Lua.truthy(battery) && (Lua.isNumber(battery.level) || (Lua.isString(battery.level) && battery.level.trim() !== ""))
        ? Number(battery.level) : null;
    if (Number.isNaN(level)) level = null;
    if (Lua.truthy(level)) level = Math.floor(Math.max(0, Math.min(100, level)) + 0.5);
    const showBattery = components.setting("panel_battery");
    const infoWidth = width - 2 * padding - accentWidth - previewWidth - 3 * gap
        - (showBattery ? 1 + gap + batteryWidth : refreshWidth);
    const refresh = Env.ui.button({
        key: "refresh-home", glyph: "refresh", glyphSize: 16, width: refreshWidth, height: refreshWidth,
        variant: "ghost", tooltip: Env.noctalia.tr("common.refresh"),
        onClick: function() { actions.send("refresh"); }
    });
    let deviceName = label(
        Lua.truthy(phone) ? Lua.or_(phone.name, Env.noctalia.tr("common.disconnected")) : Env.noctalia.tr("common.disconnected"),
        22, "on_surface", true, infoWidth
    );
    if (model.snapshot.devices.length > 1) {
        const names = [], ids = [];
        let index = 0;
        for (let i = 0; i < model.snapshot.devices.length; i++) {
            const device = model.snapshot.devices[i];
            names[i] = components.preview(Sharing.name(model.snapshot.devices, device), 42);
            ids[i] = device.id;
            if (device.id === model.selected) index = i;
        }
        deviceName = Env.ui.select({
            key: "device-picker", options: names, selectedIndex: index, controlSize: "sm", width: infoWidth,
            onChange: function(value) {
                const i = Lua.isNumber(value) || (Lua.isString(value) && value.trim() !== "") ? Number(value) : NaN;
                if (!Number.isNaN(i) && Lua.truthy(ids[i])) {
                    model.selected = ids[i];
                    actions.render();
                }
            }
        });
    }
    const link = Lua.truthy(online) ? Lua.or_({
        lan: Env.noctalia.tr("connection.lan"), usb: "USB", relay: Env.noctalia.tr("connection.relay")
    }[phone.link], null) : null;
    let status = Env.noctalia.tr(Lua.truthy(online) ? "connection.connected" : "connection.offline");
    if (Lua.truthy(link)) status += " · " + link;
    const info = [
        deviceName,
        label(platformName(phone),
            12, "on_surface_variant", false, infoWidth),
        Env.ui.row({
            key: "phone-link", height: 25, paddingH: 8, gap: 6, radius: 12,
            align: "center", fill: Palette.color("raised")
        }, [
            Env.ui.box({width: 8, height: 8, radius: 4, fill: Lua.truthy(online) ? "secondary" : "on_surface_variant"}),
            label(status, 11, "on_surface", false, infoWidth - 30)
        ])
    ];
    if (!Lua.truthy(context.ready)) {
        const [title, detail] = components.failure(Lua.or_(model.snapshot.error, "api_unavailable"));
        info.push(Env.ui.row({key: "connection-error", height: 20, tooltip: detail}, [
            label(title, 11, "error", false, infoWidth)
        ]));
    }
    const children = [
        Env.ui.box({
            width: accentWidth, height: 112, radius: 2,
            fill: Lua.truthy(online) ? "primary" : "on_surface_variant/0.35"
        }),
        phonePreview(online),
        Env.ui.column({
            key: "phone-info", width: infoWidth, height: 120, gap: 4, align: "start", justify: "center"
        }, info)
    ];
    if (showBattery) {
        const charging = Lua.truthy(battery) ? battery.charging : null;
        const accent = Lua.truthy(level) && level <= 20 && !Lua.truthy(charging) ? "error" : "primary";
        const power = [
            Env.ui.row({height: refreshWidth, align: "center"}, [
                Env.ui.glyph({name: Lua.truthy(charging) ? "battery-charging" : "battery", size: 21, color: "on_surface"}),
                Env.ui.spacer({flexGrow: 1}), refresh
            ]),
            label(Lua.truthy(level) ? level + "%" : "—", 28, "on_surface", true, batteryWidth)
        ];
        if (Lua.truthy(level)) {
            power.push(Env.ui.progress({
                progress: level / 100, width: batteryWidth, height: 7, radius: 4,
                fill: accent, track: "on_surface_variant/0.22"
            }));
        }
        const batteryState = !Lua.truthy(level) ? "battery.unknown"
            : !Lua.truthy(online) ? "common.last_known"
            : Lua.truthy(charging) ? "battery.charging" : "battery.discharging";
        const estimate = Lua.truthy(online) && Lua.truthy(level) ? Battery.estimate(battery) : null;
        const text = Lua.truthy(estimate) ? Env.noctalia.tr("battery.estimate_card", {estimate: estimate})
            : Env.noctalia.tr(batteryState);
        power.push(label(text, 11, "on_surface_variant", false, batteryWidth));
        children.push(Env.ui.box({width: 1, height: 106, fill: Palette.color("muted_border", 0.55)}));
        children.push(Env.ui.column({
            key: "phone-battery", width: batteryWidth, height: 120, gap: 5, justify: "center"
        }, power));
    } else {
        children.push(Env.ui.column({width: refreshWidth, height: 120}, [refresh]));
    }
    return Env.ui.row({
        key: "device", width: width, height: height, padding: padding, gap: gap,
        align: "center", radius: 16, fill: Palette.color("card")
    }, children);
}
