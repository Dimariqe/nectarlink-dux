.pragma library
// Shared host bindings for the ported modules. NectarLinkService.qml fills
// `noctalia` with an object that mirrors the subset of the Noctalia Lua API
// the original plugin used; `ui` builds plain render trees for Panel.qml.
//
// noctalia contract (all synchronous unless noted):
//   tr(key, params?) -> string            translation lookup, "{name}" interpolation
//   getConfig(key) -> any                 plugin setting or undefined when unset
//   json.encode(value) -> string, json.decode(string) -> any (throws on error)
//   state.get(key) / state.set(key, v) / state.watch(key, fn)
//                                         set() stores immediately; watchers run
//                                         asynchronously (coalesced per key)
//   http(req, callback) -> bool           req {url, method, headers[], body};
//                                         callback({ok, status, body}) async
//   readFile(path) -> string | null       "~" expanded; null when unreadable
//   getenv(name) -> string | undefined
//   nowMs() -> number
//   formatTime(fmt, seconds) -> string    strftime subset: %H %M %d %m
//   notify(title, body) / notifyError(title, body)
//   runAsync(argv, callback?, timeoutMs?) -> bool
//                                         without callback: detached; with callback:
//                                         callback({exitCode, stdout, timedOut, stdoutTruncated})
//   pluginDir() -> string
//   togglePanel() / closePanel() / openSettings()
//   panelRender(tree)                     panel-only: show a ui tree
var noctalia = null;
var ui = null;