import QtQuick
import Quickshell.Io
import qs.Common

// Loads translations/<lang>.json (nested keys, "{name}" placeholders) with an
// English fallback. These are the plugin's own catalogs, not DMS term files.
QtObject {
    id: root

    property string directory: ""
    readonly property string language: {
        const parts = (I18n.locale().name || "en").split(/[_-]/);
        const name = parts[0] || "en";
        // Chinese has separate Simplified and Traditional catalogs.
        if (name === "zh")
            return ["TW", "HK", "MO"].indexOf(parts[1]) >= 0 ? "zh_TW" : "zh_CN";
        return name;
    }
    property var table: ({})
    property var fallback: ({})
    property int revision: 0

    property FileView localFile: FileView {
        path: root.directory && root.language !== "en" ? root.directory + "/translations/" + root.language + ".json" : ""
        printErrors: false
        blockLoading: true
        onLoaded: root.table = root.parse(text())
        onLoadFailed: root.table = ({})
    }

    property FileView englishFile: FileView {
        path: root.directory ? root.directory + "/translations/en.json" : ""
        printErrors: false
        blockLoading: true
        onLoaded: root.fallback = root.parse(text())
    }

    onTableChanged: revision++
    onFallbackChanged: revision++
    onLanguageChanged: if (language === "en") table = ({})

    // Components cache translated labels when they are created; read synchronously first.
    function ensureLoaded(dir) {
        if (dir && directory !== dir)
            directory = dir;
        if (englishFile.path)
            fallback = parse(englishFile.text());
        if (localFile.path)
            table = parse(localFile.text());
    }

    function parse(raw) {
        try {
            const value = JSON.parse(raw);
            return value && typeof value === "object" ? value : {};
        } catch (e) {
            return {};
        }
    }

    function lookup(source, key) {
        let value = source;
        for (const part of key.split(".")) {
            if (!value || typeof value !== "object")
                return null;
            value = value[part];
        }
        return typeof value === "string" ? value : null;
    }

    function tr(key, params) {
        let text = lookup(table, key);
        if (text === null)
            text = lookup(fallback, key);
        if (text === null)
            return key;
        if (params && typeof params === "object") {
            text = text.replace(/\{([a-zA-Z_]+)\}/g, (match, name) => params[name] !== undefined && params[name] !== null ? String(params[name]) : match);
        }
        return text;
    }
}