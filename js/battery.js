.pragma library
.import "env.js" as Env
.import "lua.js" as Lua

// Format Android's estimate; never infer a charge time from the percentage.
function estimate(battery) {
    if (!Lua.isTable(battery) || battery.charging !== true) return null;
    var minutes = battery.fullInMinutes;
    if (typeof minutes !== "number" || !(minutes > 0 && minutes <= 24 * 60 && minutes % 1 === 0)) return null;
    if (minutes < 60) return Env.noctalia.tr("battery.estimate_minutes", { minutes: minutes });
    var hours = Math.floor(minutes / 60), rest = minutes % 60;
    if (rest === 0) return Env.noctalia.tr("battery.estimate_hours", { hours: hours });
    return Env.noctalia.tr("battery.estimate_hours_minutes", { hours: hours, minutes: rest });
}
