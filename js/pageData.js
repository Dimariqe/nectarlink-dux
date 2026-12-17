.pragma library
.import "env.js" as Env
.import "lua.js" as Lua

// Validation and projections of untrusted page replies.
// NectarLinkSection: "messages" | "calls" | "photos" | "apps" | "deck"
// NectarLinkPageItem: { id, thumbnailPath?, iconPath?, title? }
// NectarLinkPageData: { items, albums?, photoDetailsIncomplete? }
var pageText = ["notice", "appScope"];
var pageFlags = [
    "more", "reply", "dial", "control", "log", "smsIncomplete", "localChatsIncomplete", "photoDetailsIncomplete"
];
var itemText = ["title", "subtitle", "kind", "number", "thumbnailPath", "iconPath", "appScope"];
var itemNumbers = ["date", "size", "duration"];
var itemFlags = ["outgoing"];
var albumText = ["name"];
var callText = ["id", "name", "number"];
var previewFields = { photos: "thumbnailPath", apps: "iconPath" };

function safeNumber(value) {
    return typeof value === "number" && value >= -9007199254740991 && value <= 9007199254740991;
}

function optionalFields(row, keys, expected) {
    for (var key of keys) {
        var field = row[key];
        if (field != null && (typeof field !== expected || (expected === "number" && !safeNumber(field)))) return false;
    }
    return true;
}

function validArray(values, validItem) {
    if (!Array.isArray(values)) return false;
    var length = values.length, count = 0;
    for (var key of Object.keys(values)) {
        var index = Number(key), value = values[key];
        if (!Number.isInteger(index) || index < 0 || index >= length || String(index) !== key || !validItem(value)) return false;
        count += 1;
    }
    return count === length;
}

function isString(value) {
    return typeof value === "string";
}

function validItem(item) {
    return Lua.isTable(item)
        && typeof item.id === "string"
        && optionalFields(item, itemText, "string")
        && optionalFields(item, itemNumbers, "number")
        && optionalFields(item, itemFlags, "boolean")
        && (item.size == null || item.size >= 0)
        && (item.duration == null || item.duration >= 0)
        && (item.addresses == null || validArray(item.addresses, isString));
}

function validAlbum(album) {
    return Lua.isTable(album) && typeof album.id === "string" && optionalFields(album, albumText, "string");
}

function validCall(call) {
    return Lua.isTable(call) && typeof call.state === "string" && optionalFields(call, callText, "string")
        && (call.state === "ended" || typeof call.id === "string");
}

// Reject malformed fields before a reply can replace a working cache entry.
function valid(data) {
    return Lua.isTable(data)
        && optionalFields(data, pageText, "string")
        && optionalFields(data, pageFlags, "boolean")
        && validArray(data.items, validItem)
        && (data.albums == null || validArray(data.albums, validAlbum))
        && (data.active == null || validCall(data.active));
}

function shallowCopy(value) {
    return Lua.copyShallow(value);
}

// Strip missing images only from the visible projection, not the cache.
function previews(data, section, fileExists) {
    var field = Object.prototype.hasOwnProperty.call(previewFields, section) ? previewFields[section] : null;
    if (!Lua.truthy(field) || !Lua.truthy(fileExists)) return [data, true];
    var items = null;
    for (var index = 0; index < data.items.length; index++) {
        var row = data.items[index], path = row[field];
        if (typeof path === "string" && !Lua.truthy(fileExists(path))) {
            if (items === null) items = shallowCopy(data.items);
            var displayRow = shallowCopy(row);
            delete displayRow[field];
            items[index] = displayRow;
        }
    }
    if (items === null) return [data, true];
    var display = shallowCopy(data);
    display.items = items;
    return [display, false];
}

// Return the IDs that still need a photo preview.
function missingThumbnails(data) {
    var ids = [];
    for (var row of data.items) {
        if (!Lua.truthy(row.thumbnailPath)) ids.push(row.id);
    }
    return ids;
}

// Merge the second photo reply without editing rows shared with an earlier view.
function mergePhotoDetails(data, details) {
    var paths = Object.create(null);
    for (var row of details.items) {
        if (row.thumbnailPath == null) delete paths[row.id];
        else paths[row.id] = row.thumbnailPath;
    }
    var merged = shallowCopy(data);
    var albums = Lua.or_(details.albums, data.albums);
    if (albums == null) delete merged.albums;
    else merged.albums = albums;
    merged.items = [];
    var complete = merged.albums != null && details.photoDetailsIncomplete !== true;
    for (var index = 0; index < data.items.length; index++) {
        var row = data.items[index], path = paths[row.id];
        if (Lua.truthy(path) && path !== row.thumbnailPath) {
            row = shallowCopy(row);
            row.thumbnailPath = path;
        }
        merged.items[index] = row;
        if (!Lua.truthy(row.thumbnailPath)) complete = false;
    }
    return [merged, complete];
}
