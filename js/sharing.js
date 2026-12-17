.pragma library
.import "env.js" as Env
.import "lua.js" as Lua

function recipient(devices, id, addressed) {
    if (typeof id !== "string" || id === "") return null;
    if (Lua.truthy(addressed)) {
        // Desktop also accepts names and prefixes. Only a complete 32-byte
        // z-base-32 ID (one significant bit in the last symbol) is unambiguous.
        if (id.length !== 52 || !/^[ybndrfg8ejkmcpqxot1uwisza345h769]+[yo]$/.test(id)) return null;
    } else if (Lua.len(devices) !== 1) {
        return null;
    }
    for (var index = 0; index < Lua.len(devices); index++) {
        var device = devices[index];
        if (device == null) break;
        if (Lua.isTable(device) && device.id === id && device.online === true) return device;
    }
    return null;
}

function name(devices, device) {
    var name = typeof device.name === "string" && device.name !== "" ? device.name : device.id;
    for (var other of devices) {
        if (other.id !== device.id && other.name === name) {
            return "[" + device.id.slice(0, 8) + "] " + name.replace(/[\x00-\x1f\x7f]/g, " ");
        }
    }
    return name.replace(/[\x00-\x1f\x7f]/g, " ");
}
