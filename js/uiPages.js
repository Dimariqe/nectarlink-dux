.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "components.js" as Components
.import "pageGuide.js" as PageGuide
.import "pageForms.js" as PageForms
.import "pageCalls.js" as PageCalls
.import "pageMessages.js" as PageMessages

// Shared section frame: give every page the same height without a global title bar.
var geometry = Components.layout;
var metrics = geometry.page;
var icons = {
  messages: "message", calls: "phone", photos: "photo",
  apps: "apps", deck: "puzzle", guide: "book",
};

function create(model, components, actions, items) {
  const label = components.label;
  const preview = components.preview;
  const note = components.pageNote;
  const forms = PageForms.create(model, components, actions);
  const calls = PageCalls.create(model, components, actions, items);
  const messages = PageMessages.create(model, components, actions, forms, items);

  function clearDetail() {
    model.detail = null;
    model.detailPart = 0;
    actions.render();
  }

  function headingButton(key, glyph, hint, onClick, text, width, enabled) {
    return Env.ui.button({
      key: key, glyph: glyph, glyphSize: 17,
      text: text, tooltip: Env.noctalia.tr(hint), width: Lua.or_(width, 34), height: 34,
      controlSize: "sm", fontSize: Lua.truthy(text) ? 13 : null,
      variant: Lua.truthy(text) ? "primary" : "ghost",
      enabled: enabled !== false,
      onClick: enabled !== false ? onClick : null,
    });
  }

  function header(phone, online, width, view, settings, refresh) {
    const page = model.page, detail = model.detail;
    let title = components.titles[page];
    let subtitle = Env.noctalia.tr("pages." + page + "_hint");
    let leading = components.iconBadge(icons[page], 40, null, null, 21);
    const target = model.selected;
    if (Lua.truthy(detail) && page === "photos") {
      subtitle = title;
      title = preview(detail.title, 62);
      if (title === "") title = subtitle;
      leading = headingButton("back-to-list", "chevron-left", "common.back_to_list", clearDetail);
    }

    const trailing = [];
    let reserved = 0;
    function append(node, nodeWidth) {
      trailing.push(node);
      reserved = reserved + Lua.or_(nodeWidth, node.props.width) + 8;
    }
    if (Lua.truthy(phone) && page !== "guide") {
      const status = Lua.truthy(online) ? Env.noctalia.tr("connection.connected")
        : (model.snapshot.state === "ready" ? Env.noctalia.tr("common.phone_offline")
          : Env.noctalia.tr("common.no_connection"));
      append(Env.ui.row({
        key: "page-phone", gap: 6, height: 26, paddingH: 8, radius: 9,
        fill: Palette.color("raised", 0.72), align: "center",
        tooltip: preview(phone.name, 96) + " · " + status,
      }, [
        Env.ui.box({ width: 6, height: 6, radius: 3, fill: Lua.truthy(online) ? "primary" : "on_surface_variant" }),
        label(phone.name, 11, "on_surface_variant", false, 166),
      ]), 194);
    }
    if (page === "messages") {
      const smsDenied = Lua.truthy(model.snapshot.smsDenied) ? model.snapshot.smsDenied[target] : null;
      append(headingButton("new-sms", "message-plus", "messages.new_sms", function() {
        if (model.selected !== target) return;
        actions.selectThread({ id: "", kind: "sms", title: Env.noctalia.tr("messages.new_sms"), addresses: [] });
      }, Env.noctalia.tr("messages.new_sms"), 142, phone != null && !Lua.truthy(smsDenied)
        && (!Lua.truthy(model.thread) || model.thread.id !== "")));
    } else if (page === "photos" && Lua.truthy(detail)) {
      const dispatch = actions.bindAction("page", target);
      const [waiting, waitingFor] = actions.actionBusy("page");
      append(headingButton("download-photo", "download", "photos.download", function() {
        if (model.detail === detail) dispatch({ action: "photo", id: detail.id });
      }, Env.noctalia.tr(waitingFor === "photo" ? "common.sending" : "photos.download"), 185, Lua.truthy(online) && !Lua.truthy(waiting)
        && typeof detail.id === "string" && detail.id !== ""));
    }
    if (Lua.truthy(view) && view.status === "ready" && (Lua.truthy(view.refreshing) || Lua.truthy(view.stale))) {
      let reason = null;
      if (Lua.truthy(view.error)) {
        const [name, description] = components.failure(view.error);
        reason = name + ". " + description;
      }
      const color = Lua.truthy(view.error) ? "error" : "on_surface_variant";
      append(Env.ui.row({
        key: "page-cache", height: 26, gap: 5, paddingH: 8, radius: 9,
        align: "center", fill: Palette.color("raised", 0.72),
        tooltip: Lua.truthy(view.refreshing) ? Env.noctalia.tr("cache.refreshing") : Lua.or_(reason,
          Env.noctalia.tr(Lua.truthy(view.refreshFailed) ? "cache.refresh_failed" : "cache.saved")),
      }, [
        Env.ui.glyph({
          name: Lua.truthy(view.refreshing) ? "refresh" : "clock",
          size: 14, color: color,
        }),
        label(Env.noctalia.tr(Lua.truthy(view.refreshing) ? "cache.updating_badge" : "cache.saved_badge"), 11, color, false, 83),
      ]), 118);
    }
    if (page !== "guide" && (Lua.truthy(model.snapshot.error) || (Lua.truthy(view) && Lua.truthy(view.error)))) {
      append(headingButton("help-releases", "book", "common.releases_help", function() {
        actions.send("open_releases");
      }));
    }
    if (page !== "guide") {
      const hint = page === "messages" && Lua.truthy(model.thread) && model.thread.id !== ""
        ? "messages.refresh_both" : "common.refresh_page";
      append(headingButton("refresh-page", "refresh", hint, function() {
        refresh(true);
      }, null, null, phone != null));
    }
    if (Lua.truthy(settings)) append(settings);

    const textWidth = width - reserved - 64;
    const children = [
      leading,
      Env.ui.column({ gap: 0 }, [
        label(title, 20, "on_surface", true, textWidth),
        label(subtitle, 11, "on_surface_variant", false, textWidth),
      ]),
      Env.ui.spacer({ flexGrow: 1 }),
    ];
    for (const node of trailing) children.push(node);
    return Env.ui.row({
      key: "page-heading", width: width, height: metrics.heading, gap: 8, align: "center",
    }, children);
  }

  function photoPreview(width) {
    const detail = model.detail;
    return Env.ui.column({
      key: "photo-preview", width: width, height: metrics.body, padding: 8,
      radius: 12, fill: Palette.color("raised", 0.72), align: "center", justify: "center",
    }, [
      typeof detail.thumbnailPath === "string" ? Env.ui.image({
        path: detail.thumbnailPath, width: width - 16, height: metrics.body - 16,
        fit: "contain", radius: 8,
      }) : label(Env.noctalia.tr("photos.no_thumbnail"), 13, "on_surface_variant", false, width - 32),
    ]);
  }

  function renderPage(phone, online, width, settings) {
    const inner = width - 2 * metrics.padding;
    let view = model.pageView;
    if (Lua.truthy(view) && view.key !== model.pageKey) view = null;
    const data = Lua.truthy(view) && view.status === "ready" ? Lua.or_(view.data, null) : null;
    function refresh(force) {
      model.pageKey = null;
      actions.loadPage(force);
      actions.render();
    }
    const rows = [];
    function add(node) {
      if (Lua.truthy(node)) rows.push(node);
    }

    const page = model.page;
    function stateNote(noteWidth, state, key) {
      const failed = Lua.truthy(state) && state.status !== "loading";
      const reason = Lua.or_(model.snapshot.error, Lua.or_(
        Lua.truthy(state) ? state.error : null,
        Lua.truthy(state) && state.status === "unsupported" ? "unsupported" : null));
      let title, description;
      if (Lua.truthy(reason)) {
        [title, description] = components.failure(reason);
      } else if (!Lua.truthy(phone)) {
        title = Env.noctalia.tr("pages.no_phone");
        description = Env.noctalia.tr("pages.no_phone_hint");
      } else if (failed) {
        title = Env.noctalia.tr("pages.failed");
        description = Env.noctalia.tr("pages.retry_hint");
      } else {
        title = Env.noctalia.tr("pages.loading");
        description = Env.noctalia.tr("pages.loading_hint");
      }
      return note(title, description, Lua.truthy(reason) ? "info-circle" : icons[page], noteWidth, 104,
        Lua.truthy(reason) || failed ? "error" : null, Lua.or_(key, "page-state"));
    }

    if (page === "guide") {
      add(PageGuide.render(model, components, actions, inner));
    } else if (page === "calls") {
      add(calls.render(inner, online, data, function(width) {
        return stateNote(width, view);
      }, refresh));
    } else if (page === "messages") {
      add(messages.render(inner, online, view, stateNote, refresh));
    } else if (Lua.truthy(model.detail)) {
      add(photoPreview(inner));
    } else if (page === "apps") {
      const pagination = Lua.truthy(data) ? items.render(add, online, inner, data, refresh) : null;
      rows.unshift(forms.appSearch(inner, refresh, pagination));
      if (!Lua.truthy(data)) add(stateNote(inner, view));
    } else {
      if (page === "photos") add(forms.photoAlbums(inner, data, refresh));
      if (Lua.truthy(data)) {
        items.render(add, online, inner, data, refresh);
      } else {
        add(stateNote(inner, view));
      }
    }

    return Env.ui.column({
      key: "sidebar-page",
      width: width, height: geometry.bodyHeight, padding: metrics.padding, gap: metrics.gap,
      align: "start", radius: 14, fill: Palette.color("card"),
    }, [
      header(phone, online, inner, view, settings, refresh),
      Env.ui.column({
        key: "page-body", width: inner, height: metrics.body, gap: metrics.gap, align: "start",
      }, rows),
    ]);
  }
  return { render: renderPage };
}