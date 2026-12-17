.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "components.js" as Components

// A bound thread list on the left, the selected source on the right.
var metrics = Components.layout.page;
var pad = 9, gap = 6;
var rowHeight = 46, rowGap = 5;
var headingHeight = 36;

function create(model, components, actions, forms, items) {
  const label = components.label, preview = components.preview;

  function contactTitle(thread) {
    let title = preview(thread.title, 80);
    if (title !== "") return title;
    if (Lua.isTable(thread.addresses)) {
      const addresses = [];
      for (let index = 0; index < Lua.len(thread.addresses); index++) {
        const address = thread.addresses[index];
        if (typeof address === "string") addresses.push(address);
      }
      title = preview(addresses.join(", "), 80);
    }
    return title !== "" ? title : Env.noctalia.tr("messages.message");
  }

  function clearSelection() {
    actions.selectThread(null);
  }

  function header(width, title, subtitle, controls) {
    let reserved = 6;
    for (const control of controls) reserved = reserved + control.props.width + gap;
    const textWidth = width - reserved;
    const nodes = [
      Env.ui.column({ gap: 0 }, [
        label(title, 15, "on_surface", true, textWidth),
        Lua.truthy(subtitle) ? label(subtitle, 10, "on_surface_variant", false, textWidth) : null,
      ]),
      Env.ui.spacer({ flexGrow: 1 }),
    ];
    for (const control of controls) nodes.push(control);
    return Env.ui.row({ width: width, height: headingHeight, gap: gap, align: "center" }, nodes);
  }

  function iconButton(key, glyph, hint, onClick) {
    return Env.ui.button({
      key: key, glyph: glyph, glyphSize: 17, width: 32, height: 32,
      tooltip: Env.noctalia.tr(hint), variant: "ghost", onClick: onClick,
    });
  }

  function readyData(view) {
    return Lua.truthy(view) && view.status === "ready" ? Lua.or_(view.data, null) : null;
  }

  function rows(key, width, children) {
    return Env.ui.column({
      key: key, width: width, gap: rowGap, align: "start",
      height: children.length * rowHeight + Math.max(0, children.length - 1) * rowGap,
    }, children);
  }

  function leftPane(width, stateNote) {
    const inner = width - 2 * pad;
    const nav = model.threadList, device = model.selected;
    const view = actions.threadsView();
    const data = readyData(view);
    const records = Lua.truthy(data) && Lua.isTable(data.items) ? data.items : [];
    const count = Math.min(Lua.len(records), metrics.limits.messages);
    function currentList() {
      return Lua.truthy(model.opened) && model.page === "messages" && model.selected === device
        && model.threadList === nav;
    }
    const controls = [];
    if (Lua.truthy(data) && !Lua.truthy(view.partial) && (nav.cursors.length > 0 || data.more === true || Lua.len(records) > count)) {
      controls[0] = items.steps(data, count, nav, false, function(nextNav) {
        // Moving the left pager returns to the list query, not the active thread's cursor.
        if (currentList()) actions.selectThread(null, nextNav);
      }, "thread-list-pagination", "threads-pager");
    }
    let listStatus = null;
    if (Lua.truthy(view) && Lua.truthy(view.partial)) {
      listStatus = Env.noctalia.tr(Lua.truthy(view.refreshing) ? "messages.loading_sms"
        : (view.error === "local_chats_unavailable" ? "messages.local_chats_not_loaded" : "messages.sms_not_loaded"));
    } else if (Lua.truthy(view) && Lua.truthy(view.refreshing)) {
      listStatus = Env.noctalia.tr("cache.refreshing");
    } else if (Lua.truthy(view) && Lua.truthy(view.error) && Lua.truthy(data)) {
      listStatus = Env.noctalia.tr("cache.refresh_failed");
    }
    const children = [header(inner, Env.noctalia.tr("messages.threads"), listStatus, controls)];
    function add(node) {
      if (Lua.truthy(node)) children.push(node);
    }
    if (!Lua.truthy(data)) {
      if (Lua.truthy(view) || !Lua.truthy(model.thread) || !Lua.truthy(device)) {
        add(stateNote(inner, view, "threads-state"));
      } else {
        add(components.pageNote(Env.noctalia.tr("messages.threads_unavailable"),
          Env.noctalia.tr("messages.refresh_threads_hint"), "message", inner, 104, null, "threads-state"));
        add(components.smallButton(Env.noctalia.tr("messages.refresh_threads"), clearSelection));
      }
    } else if (count === 0) {
      add(components.pageNote(Env.noctalia.tr("common.no_items"), Env.noctalia.tr("pages.messages_empty"),
        "message", inner, 104, null, "page-empty"));
    } else {
      const list = [];
      for (let index = 0; index < count; index++) {
        const thread = Lua.isTable(records[index]) ? records[index] : {};
        const selected = Lua.truthy(model.thread) && model.thread.id === thread.id && model.thread.kind === thread.kind;
        const sms = thread.kind === "sms", notification = thread.kind === "chat";
        const name = contactTitle(thread);
        const badgeWidth = 86;
        const titleWidth = inner - 46 - badgeWidth - 18;
        list[index] = Env.ui.row({
          key: "thread-item-" + (Lua.isNil(thread.id) ? "nil" : String(thread.id)), width: inner, height: rowHeight, gap: 6,
          paddingH: 8, radius: 10, align: "center",
          fill: selected ? "primary/0.19" : Palette.color("raised", 0.74),
          tooltip: name,
          onClick: function() {
            if (!currentList() || selected || typeof thread.id !== "string" || thread.id === "") return;
            if (thread.addresses != null) {
              if (!Array.isArray(thread.addresses)) return;
              for (const address of thread.addresses) {
                if (typeof address !== "string") return;
              }
            }
            actions.selectThread(thread);
          },
        }, [
          components.iconBadge(sms ? "message" : (notification ? "bell" : "message"), 28, null, null, 16),
          Env.ui.column({ flexGrow: 1, gap: 0 }, [
            label(name, 12, "on_surface", true, titleWidth),
            label(thread.subtitle, 10, "on_surface_variant", false, titleWidth),
          ]),
          label(Env.noctalia.tr(sms ? "messages.sms_source" : (notification ? "messages.notification_short"
            : "messages.message")), 10, selected ? "primary" : "on_surface_variant", false, badgeWidth),
        ]);
      }
      add(rows("thread-list", inner, list));
    }
    if (Lua.truthy(data)) add(items.notice(inner, data.notice, "threads-notice"));
    return Env.ui.column({
      key: "message-threads", width: width, height: metrics.body, padding: pad, gap: gap,
      radius: 12, fill: Palette.color("raised", 0.32),
    }, children);
  }

  function messageRows(width, records, count, thread) {
    const device = model.selected, pageKey = model.pageKey;
    const list = [];
    for (let index = 0; index < count; index++) {
      const item = Lua.isTable(records[index]) ? records[index] : {};
      // Notification records are an event list even if the API marks one as outgoing.
      const sms = thread.kind === "sms";
      const outgoing = item.outgoing === true;
      const bubble = sms && outgoing;
      const cardWidth = sms ? Math.floor(width * 0.86) : width;
      let time = null;
      if (Lua.truthy(Env.noctalia.formatTime) && typeof item.date === "number" && item.date > 0 && item.date < 253402300800000) {
        time = Env.noctalia.formatTime("%d.%m · %H:%M", Math.floor(item.date / 1000));
      }
      const textWidth = cardWidth - 68 - (Lua.truthy(time) ? 90 : 0);
      const title = preview(item.title, 66);
      const children = [
        components.iconBadge(outgoing ? "arrow-up-right" : (sms ? "message" : "bell"), 28, null, null, 16),
        Env.ui.column({ flexGrow: 1, gap: 0 }, [
          label(title !== "" ? title : Env.noctalia.tr(outgoing ? "messages.you" : "messages.message"),
            12, "on_surface", true, textWidth),
          label(item.subtitle, 11, "on_surface_variant", false, textWidth),
        ]),
      ];
      if (Lua.truthy(time)) children.push(label(time, 10, "on_surface_variant", false, 84));
      children.push(Env.ui.glyph({ name: "chevron-right", size: 14, color: "on_surface_variant" }));
      const card = Env.ui.row({
        key: "page-item-" + (Lua.isNil(item.id) ? "nil" : String(item.id)), width: cardWidth, height: rowHeight,
        gap: 7, paddingH: 8, radius: 9, align: "center",
        fill: bubble ? "primary/0.15" : Palette.color("raised", 0.76),
        tooltip: title,
        onClick: function() {
          if (!Lua.truthy(model.opened) || model.page !== "messages" || model.selected !== device || model.pageKey !== pageKey
            || model.thread !== thread || typeof item.id !== "string" || item.id === "") return;
          model.detail = item;
          model.detailPart = 0;
          actions.render();
        },
      }, children);
      list[index] = sms ? Env.ui.row({
        width: width, height: rowHeight, justify: outgoing ? "end" : "start",
      }, [card]) : card;
    }
    return rows("page-list", width, list);
  }

  function fullText(width) {
    const detail = model.detail;
    let text = typeof detail.subtitle === "string" ? detail.subtitle : "";
    text = text.replace(/\r\n|\r|\u0085|\u2028|\u2029/g, "\n");
    const points = Lua.codePoints(text);
    // Page on character and line boundaries so the full text stays readable.
    let first = 0, nextByte = 0;
    for (let part = 0; part <= model.detailPart; part++) {
      first = nextByte;
      nextByte = Math.min(first + 220, points.length);
      let from = first;
      for (let index = 1; index <= 12; index++) {
        const newline = points.indexOf("\n", from);
        if (newline < 0 || newline >= nextByte) break;
        from = newline + 1;
        if (index === 12) nextByte = from;
      }
    }
    const block = Env.ui.column({
      key: "message-detail", width: width, height: metrics.body - 2 * pad - headingHeight - gap,
      padding: 12, radius: 10, fill: Palette.color("raised", 0.74),
    }, [
      Env.ui.label({
        text: points.slice(first, nextByte).join(""), fontFamily: "sans-serif", fontSize: 14,
        maxLines: 20, maxWidth: width - 24, color: "on_surface",
      }),
    ]);
    const controls = [];
    if (model.detailPart > 0 || nextByte < points.length) {
      controls[0] = components.pageSteps(model.detailPart + 1, function() {
        if (model.detail !== detail) return;
        model.detailPart = Math.max(0, model.detailPart - 1);
        actions.render();
      }, function() {
        if (model.detail !== detail) return;
        model.detailPart = model.detailPart + 1;
        actions.render();
      }, model.detailPart > 0, nextByte < points.length, "text-pagination");
    }
    controls.push(iconButton("back-to-message", "chevron-left", "common.back_to_list", function() {
      model.detail = null;
      model.detailPart = 0;
      actions.render();
    }));
    return [block, controls];
  }

  function rightPane(width, online, view, stateNote, refresh) {
    const inner = width - 2 * pad;
    const thread = model.thread;
    const children = [];
    function add(node) {
      if (Lua.truthy(node)) children.push(node);
    }
    if (!Lua.truthy(thread)) {
      add(header(inner, Env.noctalia.tr("messages.choose_thread"), null, []));
      add(components.pageNote(Env.noctalia.tr("messages.choose_thread_title"), Env.noctalia.tr("messages.choose_thread_hint"),
        "message", inner, 100, null, "choose-thread"));
    } else {
      const sms = thread.kind === "sms", notification = thread.kind === "chat";
      let source = Env.noctalia.tr(sms ? "messages.sms_source" : (notification
        ? "messages.notification_source" : "messages.message"));
      const controls = [iconButton("back-to-threads", "x", "messages.back_to_threads", clearSelection)];
      if (Lua.truthy(model.detail)) {
        const [detail, textControls] = fullText(inner);
        add(header(inner, contactTitle(thread), source, textControls));
        add(detail);
      } else if (thread.id === "") {
        add(header(inner, Env.noctalia.tr("messages.new_sms"), null, controls));
        add(components.pageNote(Env.noctalia.tr("messages.recipient"), Env.noctalia.tr("messages.compose_hint"),
          "phone", inner, 92));
        add(forms.recipient(inner));
        add(forms.composer(inner, online, null));
      } else {
        const data = readyData(view);
        const messages = Lua.truthy(data) && Lua.isTable(data.items) ? data.items : [];
        const count = Math.min(Lua.len(messages), metrics.limits.thread);
        if (Lua.truthy(data) && (model.cursors.length > 0 || data.more === true || Lua.len(messages) > count)) {
          controls.unshift(items.pageSteps(data, count, sms, refresh));
        }
        if (Lua.truthy(data) && data.reply !== true) {
          source = source + " · " + Env.noctalia.tr("messages.reply_unavailable");
        }
        add(header(inner, contactTitle(thread), source, controls));
        if (!Lua.truthy(data)) {
          add(stateNote(inner, view, "message-state"));
        } else if (count === 0) {
          add(components.pageNote(Env.noctalia.tr("common.no_items"), Env.noctalia.tr("pages.messages_empty"),
            "info-circle", inner, 96));
        } else {
          add(messageRows(inner, messages, count, thread));
        }
        if (notification) {
          add(items.notice(inner, Env.noctalia.tr("messages.history_notice")));
        } else if (Lua.truthy(data)) {
          add(items.notice(inner, data.notice));
        }
        add(forms.composer(inner, online, data));
      }
    }
    return Env.ui.column({
      key: "message-thread", width: width, height: metrics.body, padding: pad, gap: gap,
      radius: 12, fill: Palette.color("raised", 0.32),
    }, children);
  }

  function render(width, online, view, stateNote, refresh) {
    const splitGap = 10, listWidth = 338;
    return Env.ui.row({
      key: "messages-layout", width: width, height: metrics.body, gap: splitGap, align: "start",
    }, [
      leftPane(listWidth, stateNote),
      rightPane(width - listWidth - splitGap, online, view, stateNote, refresh),
    ]);
  }
  return { render: render };
}
