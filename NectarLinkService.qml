import QtQuick
import Quickshell
import Quickshell.Io
import qs.Common
import qs.Services
import qs.Modules.Plugins
import "js/env.js" as Env
import "js/ui.js" as UiLib
import "js/service.js" as Service
import "js/panel.js" as Panel

// Daemon surface: owns the NectarLink connection (js/service.js) and the panel
// controller (js/panel.js). It implements the small `noctalia.*` host API the
// ported modules expect. Credentials never leave js/api.js.
PluginComponent {
    id: root

    property var popoutService: null

    // Mirrors the Noctalia manifest defaults.
    readonly property var defaults: ({
            "apps_display": "icons_text",
            "panel_controls": true,
            "show_percentage": true,
            "show_charging": true,
            "show_name": false,
            "hide_offline": false,
            "panel_battery": true,
            "panel_actions": true,
            "executable": "",
            "panel_timeline": true,
            "panel_notifications": true,
            "panel_navigation": true
        })

    // Decoded copy of the latest service snapshot, for bar widgets.
    property var snapshot: ({
            "state": "unconfigured",
            "devices": []
        })
    property var panelTree: null
    property bool panelOpen: false
    property var widgets: []
    property int configRevision: 0

    readonly property alias translations: translations
    readonly property string directory: pluginService && pluginId ? pluginService.getPluginPath(pluginId) : ""

    signal closePanelRequested
    signal panelHover(string state, string key)

    property var service: null
    property var panel: null

    Translations {
        id: translations
        directory: root.directory
        onRevisionChanged: {
            if (root.panel && root.panelOpen)
                root.panel.onConfigChanged();
        }
    }

    // ---- state bus (Noctalia's noctalia.state) ----
    property var _state: ({})
    property var _watchers: ({})
    property var _dirty: ({})
    property bool _flushQueued: false

    function stateGet(key) {
        return _state[key];
    }

    function stateSet(key, value) {
        _state[key] = value;
        if (!_watchers[key])
            return;
        _dirty[key] = true;
        if (!_flushQueued) {
            _flushQueued = true;
            Qt.callLater(_flushState);
        }
    }

    function stateWatch(key, fn) {
        if (!_watchers[key])
            _watchers[key] = [];
        _watchers[key].push(fn);
    }

    function _flushState() {
        _flushQueued = false;
        const keys = Object.keys(_dirty);
        _dirty = {};
        for (const key of keys) {
            for (const fn of (_watchers[key] || [])) {
                try {
                    fn(_state[key]);
                } catch (e) {
                    console.warn("NectarLink: watcher for", key, "failed:", e, e.stack || "");
                }
            }
        }
    }

    // ---- host helpers ----
    function expandHome(path) {
        if (typeof path === "string" && path.startsWith("~/"))
            return Quickshell.env("HOME") + path.slice(1);
        return path;
    }

    FileView {
        id: tokenFile
        blockLoading: true
        printErrors: false
    }

    function readFile(path) {
        const absolute = expandHome(path);
        if (tokenFile.path !== absolute)
            tokenFile.path = absolute;
        else
            tokenFile.reload();
        const text = tokenFile.text();
        return text ? text : null;
    }

    function http(request, callback) {
        const xhr = new XMLHttpRequest();
        try {
            xhr.open(request.method || "GET", request.url);
            for (const header of (request.headers || [])) {
                const split = header.indexOf(":");
                if (split > 0)
                    xhr.setRequestHeader(header.slice(0, split).trim(), header.slice(split + 1).trim());
            }
        } catch (e) {
            return false;
        }
        xhr.onreadystatechange = function () {
            if (xhr.readyState !== XMLHttpRequest.DONE)
                return;
            const status = xhr.status || 0;
            callback({
                "ok": status >= 200 && status < 300,
                "status": status,
                "body": xhr.responseText
            });
        };
        try {
            xhr.send(request.body === undefined || request.body === null ? null : request.body);
        } catch (e) {
            return false;
        }
        return true;
    }

    function formatTime(format, seconds) {
        const qtFormat = String(format).replace(/%H/g, "HH").replace(/%M/g, "mm").replace(/%d/g, "dd").replace(/%m/g, "MM");
        return Qt.formatDateTime(new Date(seconds * 1000), qtFormat);
    }

    function notify(title, body) {
        ToastService.showInfo(title + ": " + body);
    }

    function notifyError(title, body) {
        ToastService.showError(title + ": " + body);
    }

    Component {
        id: captureProcess
        Process {
            id: proc
            property var finish: null
            property bool timedOut: false
            stdout: StdioCollector {
                id: collector
            }
            onExited: (exitCode, exitStatus) => {
                const done = finish;
                finish = null;
                if (done) {
                    const text = collector.text || "";
                    done({
                        "exitCode": exitCode,
                        "stdout": text.length > 1048576 ? text.slice(0, 1048576) : text,
                        "stdoutTruncated": text.length > 1048576,
                        "timedOut": proc.timedOut
                    });
                }
                proc.destroy();
            }
        }
    }

    Component {
        id: oneShotTimer
        Timer {
            repeat: false
            running: true
        }
    }

    function runAsync(argv, callback, timeoutMs) {
        if (!Array.isArray(argv) || argv.length === 0)
            return false;
        if (!callback) {
            Quickshell.execDetached(argv);
            return true;
        }
        const proc = captureProcess.createObject(root, {
            "command": argv
        });
        if (!proc)
            return false;
        proc.finish = callback;
        if (timeoutMs > 0) {
            const timer = oneShotTimer.createObject(root, {
                "interval": timeoutMs
            });
            timer.triggered.connect(() => {
                if (proc && proc.finish) {
                    proc.timedOut = true;
                    proc.signal(15);
                }
                timer.destroy();
            });
        }
        proc.running = true;
        return true;
    }

    function getConfig(key) {
        root.configRevision;
        const value = pluginService ? pluginService.loadPluginData(pluginId, key, undefined) : undefined;
        return value === undefined || value === null ? defaults[key] : value;
    }

    // ---- panel plumbing ----
    function registerWidget(widget) {
        if (widgets.indexOf(widget) < 0)
            widgets = widgets.concat([widget]);
    }

    function unregisterWidget(widget) {
        widgets = widgets.filter(w => w !== widget);
    }

    function togglePanel() {
        if (panelOpen) {
            closePanelRequested();
            return true;
        }
        const widget = widgets[0];
        if (!widget)
            return false;
        widget.triggerPopout();
        return true;
    }

    function panelOpened() {
        if (panelOpen || !panel)
            return;
        panelOpen = true;
        panel.onOpen();
    }

    function panelClosed() {
        if (!panelOpen || !panel)
            return;
        panelOpen = false;
        panel.onClose();
    }

    readonly property var host: ({
            "tr": (key, params) => translations.tr(key, params),
            "getConfig": key => root.getConfig(key),
            "json": {
                "encode": value => JSON.stringify(value),
                "decode": raw => JSON.parse(raw)
            },
            "state": {
                "get": key => root.stateGet(key),
                "set": (key, value) => root.stateSet(key, value),
                "watch": (key, fn) => root.stateWatch(key, fn)
            },
            "http": (request, callback) => root.http(request, callback),
            "readFile": path => root.readFile(path),
            "getenv": name => Quickshell.env(name),
            "nowMs": () => Date.now(),
            "formatTime": (format, seconds) => root.formatTime(format, seconds),
            "notify": (title, body) => root.notify(title, body),
            "notifyError": (title, body) => root.notifyError(title, body),
            "runAsync": (argv, callback, timeoutMs) => root.runAsync(argv, callback, timeoutMs),
            "pluginDir": () => root.directory,
            "togglePanel": () => root.togglePanel(),
            "closePanel": () => root.closePanelRequested(),
            "openSettings": () => {
                root.closePanelRequested();
                PopoutService.openSettingsWithTab("plugins");
            },
            "panelRender": tree => {
                root.panelTree = tree;
            }
        })

    Timer {
        id: ticker
        interval: 2000
        repeat: true
        running: root.service !== null
        onTriggered: root.service.update()
    }

    Connections {
        target: root.pluginService
        function onPluginDataChanged(changedId) {
            if (changedId !== root.pluginId || !root.service)
                return;
            root.configRevision++;
            root.service.onConfigChanged();
            root.panel.onConfigChanged();
        }
    }

    IpcHandler {
        target: "nectarlink"

        function toggle(): string {
            return root.togglePanel() ? "ok" : "no NectarLink widget on a bar";
        }

        function open(): string {
            if (root.panelOpen)
                return "ok";
            return root.togglePanel() ? "ok" : "no NectarLink widget on a bar";
        }

        function close(): string {
            root.closePanelRequested();
            return "ok";
        }

        function navigate(page: string): string {
            if (!root.panel)
                return "not ready";
            root.panel.onIpc("navigate", page);
            return "ok";
        }
    }

    function start() {
        if (service || !directory)
            return;
        translations.ensureLoaded(directory);
        Env.noctalia = host;
        Env.ui = UiLib;
        stateWatch("nl.snapshot", raw => {
            try {
                const value = JSON.parse(raw);
                if (value && typeof value === "object" && Array.isArray(value.devices))
                    root.snapshot = value;
            } catch (e) {}
        });
        service = Service.create();
        panel = Panel.create();
        service.update();
    }

    onDirectoryChanged: start()
    Component.onCompleted: start()

    Component.onDestruction: {
        ticker.running = false;
        if (Env.noctalia === host) {
            Env.noctalia = null;
        }
    }
}