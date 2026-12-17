.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "components.js" as Components

// Both input methods edit the same per-phone draft. Only an explicit call
// click dials; history rows and keystrokes never dispatch.
var metrics = Components.layout.page;
var digits = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["*", "0", "#"]];
var keyNames = { "*": "star", "#": "hash" };

function validNumber(number) {
  return number.length <= 128 && /[0-9*#]/.test(number)
    && !/[^0-9+*# ()-]/.test(number);
}

function create(model, components, actions, items) {
  const label = components.label;
  function activeCall(width, online, data) {
    const call = Lua.truthy(data) ? data.active : null;
    if (!Lua.isTable(call) || (call.state !== "active" && call.state !== "ringing")) {
      return null;
    }
    let caller = components.preview(call.name, 72);
    if (caller === "") caller = components.preview(call.number, 72);
    if (caller === "") caller = Env.noctalia.tr("calls.call");
    const device = model.selected;
    const dispatch = actions.bindAction("page", device);
    const enabled = Lua.truthy(online) && data.control === true && !Lua.truthy(actions.actionBusy("page")[0]);
    const buttons = [];
    for (const def of [
      ["answer", "calls.answer"], ["silence", "common.silent"], ["decline", "calls.end"],
    ]) {
      const command = def[0], title = Env.noctalia.tr(def[1]);
      if (command === "decline" || call.state === "ringing") {
        buttons.push(Env.ui.button({
          key: "active-" + command,
          text: title, height: 28, fontSize: 11, controlSize: "sm",
          variant: command === "answer" ? "primary" : "ghost", enabled: enabled,
          onClick: enabled ? function() {
            const live = Lua.truthy(model.pageView) ? model.pageView.data : null;
            if (!Lua.truthy(live) || !Lua.truthy(live.control) || !Lua.isTable(live.active) || live.active.id !== call.id
              || live.active.state !== call.state) return;
            dispatch({ action: command, id: call.id });
          } : null,
        }));
      }
    }
    return Env.ui.column({
      key: "active-call-toolbar", width: width, height: 70, paddingH: 7, paddingV: 4, gap: 4,
      radius: 10, fill: "primary/0.12",
    }, [
      Env.ui.row({ height: 28, gap: 6, align: "center" }, [
        components.iconBadge("phone", 26, "primary", "transparent", 17),
        Env.ui.column({ gap: 0 }, [
          label(caller, 12, "on_surface", true, width - 48),
          label(components.directions[call.state], 10, "primary", false, width - 48),
        ]),
      ]),
      Env.ui.row({ width: width - 14, height: 28, gap: 4 }, buttons),
    ]);
  }

  function render(width, online, data, stateNote, refresh) {
    const gap = 10, padding = 10, dialWidth = 354;
    const historyWidth = width - gap - dialWidth;
    const room = dialWidth - 2 * padding;
    const device = model.selected;
    const scope = model.actionScope;
    const dispatch = actions.bindAction("page", device);
    const draftKey = Lua.or_(device, "none") + "|dial";
    const number = Lua.or_(model.pageDrafts[draftKey], "");
    function revision() {
      return Lua.or_(model.pageDraftRevisions[draftKey], 0);
    }
    const displayedRevision = revision();
    const enabled = device != null;
    function currentDialer() {
      return enabled && Lua.truthy(model.opened) && model.page === "calls"
        && model.selected === device && model.actionScope === scope;
    }
    function setNumber(value, reseed) {
      if (!currentDialer() || typeof value !== "string") return;
      if (model.pageDrafts[draftKey] === value) return;
      model.pageDrafts[draftKey] = value;
      // Noctalia seeds an input only when its key changes. Recreate it for
      // history/keypad edits, but preserve focus and caret for typed edits.
      if (Lua.truthy(reseed)) model.pageDraftRevisions[draftKey] = revision() + 1;
      actions.render();
    }
    function press(symbol) {
      return function() {
        const current = Lua.or_(model.pageDrafts[draftKey], "");
        if (current.length < 128) setNumber(current + symbol, true);
      };
    }
    function erase() {
      const current = Lua.or_(model.pageDrafts[draftKey], "");
      if (current !== "") setNumber(Lua.codePoints(current).slice(0, -1).join(""), true);
    }

    const innerHistory = historyWidth - 2 * padding;
    const records = [];
    function addRecord(node) {
      if (Lua.truthy(node)) records.push(node);
    }
    let pagination = null;
    if (Lua.truthy(data)) {
      pagination = items.render(addRecord, online, innerHistory, data, refresh, function(value) {
        setNumber(value, true);
      });
    } else {
      addRecord(stateNote(innerHistory));
    }
    const historyHeading = [label(Env.noctalia.tr("calls.history"), 16, "on_surface", true, innerHistory - 114)];
    if (Lua.truthy(pagination)) {
      historyHeading[1] = Env.ui.spacer({ flexGrow: 1 });
      historyHeading[2] = pagination;
    }
    records.unshift(Env.ui.row({
      width: innerHistory, height: 34, gap: 8, align: "center",
    }, historyHeading));

    const ongoing = activeCall(room, online, data);
    const padGap = 6, keyHeight = Lua.truthy(ongoing) ? 45 : 54;
    const keyWidth = Math.floor((room - 2 * padGap) / 3);
    const keypad = [];
    for (let row = 0; row < digits.length; row++) {
      const symbols = digits[row], keys = [];
      for (const symbol of symbols) {
        keys.push(Env.ui.button({
          key: "dial-key-" + Lua.or_(keyNames[symbol], symbol),
          text: symbol, variant: "outline", controlSize: "sm", fontSize: 18,
          width: keyWidth, height: keyHeight,
          enabled: enabled, onClick: enabled ? press(symbol) : null,
        }));
      }
      keypad[row] = Env.ui.row({
        width: room, height: keyHeight, gap: padGap, justify: "center",
      }, keys);
    }

    const body = [Env.ui.row({ height: 32, align: "center" }, [
      label(Env.noctalia.tr("calls.new_call"), 16, "on_surface", true, room),
    ])];
    body.push(ongoing);
    body.push(Env.ui.row({
      key: "dial-toolbar", width: room, height: 40, gap: 6, align: "center",
    }, [
      Env.ui.input({
        key: "dial-number-" + (Lua.isNil(device) ? "nil" : String(device)) + "-" + displayedRevision, value: number,
        placeholder: Env.noctalia.tr("calls.number"), controlSize: "sm",
        height: 36, flexGrow: 1, enabled: enabled,
        onChange: function(value) {
          if (revision() === displayedRevision) setNumber(value, false);
        },
      }),
      Env.ui.button({
        key: "dial-key-plus", glyph: "plus", glyphSize: 18, width: 32, height: 34,
        variant: "ghost", controlSize: "sm", tooltip: Env.noctalia.tr("calls.add_plus"),
        enabled: enabled, onClick: enabled ? press("+") : null,
      }),
      Env.ui.button({
        key: "dial-erase", glyph: "backspace", glyphSize: 19, width: 32, height: 34,
        tooltip: Env.noctalia.tr("calls.erase"), variant: "ghost",
        enabled: enabled && number !== "", onClick: enabled && number !== "" ? erase : null,
      }),
    ]));
    body.push(Env.ui.column({
      key: "dial-keypad", width: room, height: 4 * keyHeight + 3 * padGap, gap: padGap,
    }, keypad));
    const [waiting, waitingFor] = actions.actionBusy("page");
    const canDial = Lua.truthy(online) && data != null && data.dial === true && validNumber(number) && !Lua.truthy(waiting);
    body.push(Env.ui.row({ width: room, height: 36, gap: 7, align: "center" }, [
      components.smallButton(Env.noctalia.tr("common.clear"), function() {
        setNumber("", true);
      }, enabled && number !== ""),
      Env.ui.button({
        key: "dial-submit", text: Env.noctalia.tr(waitingFor === "dial" ? "common.sending" : "calls.dial"),
        glyph: "phone",
        glyphSize: 17, controlSize: "sm", height: 36, flexGrow: 1,
        variant: "primary", enabled: canDial,
        onClick: canDial ? function() {
          if (!currentDialer()) return;
          const view = Lua.truthy(model.pageView) ? model.pageView.data : null;
          const draft = Lua.or_(model.pageDrafts[draftKey], "");
          if (!Lua.truthy(view) || view.dial !== true || !validNumber(draft)) return;
          dispatch({ action: "dial", text: draft });
        } : null,
      }),
    ]));
    const hint = !Lua.truthy(device) ? "common.connect_phone"
      : (!Lua.truthy(online) ? "common.phone_offline"
        : (number !== "" && !validNumber(number) ? "calls.number_hint"
          : (Lua.truthy(data) && data.dial !== true ? "calls.permission_hint" : "calls.dial_hint")));
    body.push(label(Env.noctalia.tr(hint), 11, "on_surface_variant", false, room));

    return Env.ui.row({
      key: "calls-layout", width: width, height: metrics.body, gap: gap, align: "start",
    }, [
      Env.ui.column({
        key: "call-history", width: historyWidth, height: metrics.body,
        gap: 6, padding: padding, radius: 12, fill: Palette.color("raised", 0.32),
      }, records),
      Env.ui.column({
        key: "dial-form", width: dialWidth, height: metrics.body,
        gap: 6, padding: padding, radius: 12, fill: Palette.color("raised", 0.46),
      }, body),
    ]);
  }
  return { render: render };
}