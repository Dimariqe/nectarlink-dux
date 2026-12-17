.pragma library
.import "env.js" as Env
.import "lua.js" as Lua

// Auth and HTTP. Credentials stay in this module and request headers;
// never publish them to UI state or pass them on a command line.

// NectarLinkCredentials: { token: string, port: integer, epoch: integer }
// NectarLinkReply: function(ok, status, data, reason)
var TOKEN_FILE = "~/.local/share/Nectarlink/api-token.json";
var statusErrors = { 0: "api_unavailable", 401: "unauthorized", 403: "permission", 404: "unsupported" };

function loopbackIsDirect() {
    if (!Lua.truthy(Env.noctalia.getenv)) return true;
    function present(name) {
        var value = Env.noctalia.getenv(name);
        return typeof value === "string" && value !== "" ? value : null;
    }
    // Noctalia's libcurl HTTP binding uses the process proxy environment.
    // It doesn't yet offer a request-local bypass. Never send the bearer
    // token through an HTTP proxy; require a known matching NO_PROXY entry.
    if (!(present("http_proxy") || present("all_proxy") || present("ALL_PROXY"))) return true;
    var bypass = present("no_proxy") || present("NO_PROXY") || "";
    if (bypass === "*") return true;
    for (var entry of Lua.or_(bypass.match(/[^,]+/g), [])) {
        var match = /^[ \t]*([^ \t]*)[ \t]*$/.exec(entry);
        if (!match) break; // libcurl stops at whitespace not followed by a comma.
        var host = match[1];
        if (host === "127.0.0.1" || host === "127.0.0.0/8") return true;
    }
    return false;
}

function canSendDirectly() {
    try {
        return loopbackIsDirect();
    } catch (error) {
        return false;
    }
}

function decode(raw) {
    if (!Lua.truthy(raw)) return null;
    try {
        return Lua.or_(Env.noctalia.json.decode(raw), null);
    } catch (error) {
        return null;
    }
}

// Report stable reasons rather than propagating errors containing local paths.
function readTokenFile() {
    if (!canSendDirectly()) return [null, "loopback_proxy"];
    var raw;
    try {
        raw = Env.noctalia.readFile(TOKEN_FILE);
    } catch (error) {
        return [null, "credentials_missing"];
    }
    if (raw == null) return [null, "credentials_missing"];
    var cfg = decode(raw);
    if (!Lua.isTable(cfg) || typeof cfg.token !== "string" || cfg.token.length !== 64 || !/^[0-9a-fA-F]+$/.test(cfg.token)
        || typeof cfg.port !== "number" || cfg.port < 1 || cfg.port > 65535 || cfg.port % 1 !== 0) {
        return [null, "credentials_invalid"];
    }
    return [cfg, null];
}

function encodeBody(path, body) {
    try {
        return Lua.or_(Env.noctalia.json.encode(body), null);
    } catch (error) {
        return null;
    }
}

// Keep synchronous host replies outside the transport's pcall as well.
function dispatch(request, receive) {
    var issuing = true, queued = null;
    var ok = true, started = null;
    try {
        started = Env.noctalia.http(request, function(response) {
            if (issuing) {
                queued = Lua.or_(queued, [response]);
            } else {
                receive(response);
            }
        });
    } catch (error) {
        ok = false;
    }
    issuing = false;
    if (queued !== null) {
        receive(queued[0]);
        return true;
    }
    return ok && started;
}

function create(onCredentialsChanged) {
    var boundToken = null, boundPort = null;
    var authEpoch = 0;

    function bindCredentials(token, port, reason) {
        if (boundToken === token && boundPort === port) return authEpoch;
        var wasBound = boundToken !== null;
        boundToken = token;
        boundPort = port;
        authEpoch += 1;
        var epoch = authEpoch;
        if (wasBound) onCredentialsChanged(reason);
        return epoch;
    }

    // Read and bind current credentials without exposing them in snapshots.
    function credentials() {
        var result = readTokenFile(), cfg = result[0], reason = result[1];
        if (!Lua.truthy(cfg)) {
            bindCredentials(null, null, reason);
            return [null, reason];
        }
        var epoch = bindCredentials(cfg.token, cfg.port, "auth_changed");
        return [{ token: cfg.token, port: cfg.port, epoch: epoch }, null];
    }

    // Send a request at most once using credentials from its own auth epoch.
    function request(path, body, callback, validatedCredentials) {
        var initialEpoch = authEpoch;
        var wasBound = boundToken !== null;
        var cfg = validatedCredentials, credentialError = null;
        if (Lua.truthy(cfg) && !canSendDirectly()) {
            bindCredentials(null, null, "loopback_proxy");
            callback(false, 0, null, "loopback_proxy");
            return;
        } else if (!Lua.truthy(cfg)) {
            var result = credentials();
            cfg = result[0];
            credentialError = result[1];
        }
        if (!Lua.truthy(cfg)) {
            callback(false, 0, null, credentialError);
            return;
        }
        // Rotation must neither forward an old intent nor revive an A→B→A credential.
        if ((wasBound && initialEpoch !== authEpoch) || cfg.epoch !== authEpoch
            || cfg.token !== boundToken || cfg.port !== boundPort) {
            callback(false, 0, null, "auth_changed");
            return;
        }
        var requestEpoch = cfg.epoch;
        var completed = false;
        function finish(ok, status, data, reason) {
            if (completed) return;
            completed = true;
            if (requestEpoch !== authEpoch) return;
            callback(ok, status, data, reason);
        }
        var encoded = Lua.truthy(body) ? encodeBody(path, body) : body;
        if (Lua.truthy(body) && !Lua.truthy(encoded)) {
            finish(false, 0, null, "request_failed");
            return;
        }
        // Desktop caps the HTTP body at 256 KiB, including JSON escaping.
        // shortcut: counts UTF-16 units; use UTF-8 bytes if this local cap must match Desktop exactly.
        if (path === "/v1/send" && typeof encoded === "string" && encoded.length > 256 * 1024) {
            finish(false, 0, null, "payload_too_large");
            return;
        }
        var started = dispatch({
            url: "http://127.0.0.1:" + String(cfg.port) + path,
            method: Lua.truthy(body) ? "POST" : "GET",
            headers: ["Authorization: Bearer " + cfg.token, "Content-Type: application/json"],
            body: encoded,
            follow_redirects: false
        }, function(res) {
            if (completed || requestEpoch !== authEpoch) {
                completed = true;
                return;
            }
            if (!Lua.isTable(res)) {
                finish(false, 0, null, "invalid_response");
                return;
            }
            var status = typeof res.status === "number" ? res.status : 0;
            var data = decode(res.body);
            var ok = res.ok === true && status === 200 && Lua.isTable(data);
            var reason = null;
            if (!ok) {
                reason = status === 200 && !Lua.isTable(data) ? "invalid_response"
                    : Lua.or_(statusErrors[status], "request_failed");
            }
            finish(ok, status, data, reason);
        });
        if (!Lua.truthy(started)) finish(false, 0, null, "api_unavailable");
    }
    return { decode: decode, credentials: credentials, request: request };
}
