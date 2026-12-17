.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "components.js" as Components

// Section lists and grids are projections of the current page, not new reads.
var metrics = Components.layout.page;
var callIcons = {
  outgoing: "arrow-up-right", incoming: "arrow-down-left",
  missed: "phone-x", rejected: "phone-x",
};

function finite(value) {
  return typeof value === "number" && value === value && Math.abs(value) <= 9007199254740991;
}

function create(model, components, actions) {
  const label = components.label, preview = components.preview;
  const badge = components.iconBadge;

  function callRow(width, key, item, title, subtitle, onClick) {
    const icon = Lua.or_(callIcons[item.subtitle], "phone");
    const missed = item.subtitle === "missed";
    let time = null;
    if (Lua.truthy(Env.noctalia.formatTime) && finite(item.date) && item.date > 0 && item.date < 253402300800000) {
      time = Env.noctalia.formatTime("%d.%m · %H:%M", Math.floor(item.date / 1000));
    }
    const textWidth = width - 80 - (Lua.truthy(time) ? 96 : 0);
    const children = [
      badge(icon, 34, missed ? "error" : "primary",
        missed ? "error/0.12" : null),
      Env.ui.column({ flexGrow: 1, gap: 1 }, [
        label(title, 13, "on_surface", true, textWidth),
        label(subtitle, 11, "on_surface_variant", false, textWidth),
      ]),
    ];
    if (Lua.truthy(time)) children.push(label(time, 10, "on_surface_variant", false, 88));
    if (Lua.truthy(onClick)) {
      children.push(Env.ui.glyph({ name: "chevron-right", size: 14, color: "on_surface_variant" }));
    }
    return Env.ui.row({
      key: key, width: width, height: metrics.callRow, gap: 9, paddingH: 8,
      align: "center", radius: 10, tooltip: title, onClick: onClick,
      fill: Palette.color("raised", 0.72),
    }, children);
  }

  function cell(gallery, key, item, title, subtitle, onClick) {
    const page = gallery.page, w = gallery.cellWidth, h = gallery.cellHeight;
    const children = [];
    let padding = page === "photos" ? 6 : 4;
    const gap = 4;
    if (page === "deck") padding = h >= 94 ? 10 : (h >= 60 ? 6 : 4);
    const inner = w - 2 * padding;
    if (page === "photos") {
      const imageHeight = h - 2 * padding - gap - 18;
      children[0] = typeof item.thumbnailPath === "string" ? Env.ui.image({
        path: item.thumbnailPath, width: inner, height: imageHeight, fit: "cover", radius: 8,
      }) : Env.ui.column({
        width: inner, height: imageHeight, align: "center", justify: "center",
        fill: "on_surface_variant/0.08", radius: 8,
      }, [Env.ui.glyph({ name: "photo", size: 28, color: "on_surface_variant" })]);
      children[1] = Env.ui.row({ width: inner, height: 18, gap: 5, paddingH: 2, align: "center" }, [
        label(title, 11, "on_surface", true, inner - 4),
      ]);
    } else if (page === "apps") {
      const side = Lua.truthy(gallery.names) ? 34 : 26;
      children[0] = Env.ui.row({ width: inner, height: side, align: "center", justify: "center" }, [
        typeof item.iconPath === "string"
          ? Env.ui.image({ path: item.iconPath, width: side, height: side, fit: "contain" })
          : Env.ui.glyph({ name: "apps", size: side, color: "primary" }),
      ]);
      if (Lua.truthy(gallery.names)) {
        children[1] = Env.ui.column({ width: inner, height: 32, align: "center", justify: "center" }, [
          Env.ui.label({
            text: title, fontFamily: "sans-serif", fontSize: 11, color: "on_surface",
            maxWidth: inner, maxLines: 2, textAlign: "center",
          }),
        ]);
      }
    } else {
      const large = h >= 88;
      const badgeSide = large ? 34 : Math.min(24, h - 8);
      children[0] = badge(Lua.or_(components.deckGlyphs[item.kind], "layout-grid"), badgeSide,
        "primary", null, large ? 21 : Math.min(17, badgeSide - 2));
      if (h >= 58) {
        children[1] = Env.ui.column({ width: inner, height: 18, justify: "center" }, [
          label(title, 12, "on_surface", true, inner),
        ]);
      }
      if (large && subtitle !== "") {
        children[2] = Env.ui.column({ width: inner, height: 14 }, [
          label(subtitle, 10, "on_surface_variant", false, inner),
        ]);
      }
    }
    const centered = page === "apps" || (page === "deck" && h < 58);
    const node = Env.ui.column({
      key: key, width: w, height: h, padding: padding, gap: gap, radius: 10,
      align: centered ? "center" : "start",
      justify: page === "photos" ? "start" : "center",
      tooltip: title + (subtitle !== "" ? " · " + subtitle : ""),
      onClick: onClick,
      onHover: page === "apps" ? "onTileHover" : null,
      fill: page === "apps" ? components.appTileFill(model.hovered === key) : Palette.color("raised", 0.72),
    }, children);
    if (page === "apps") model.appHoverNodes[key] = node;
    return node;
  }

  function gridLayout(page, width, count) {
    const gap = metrics.itemGap;
    let columns = 4;
    const apps = page === "apps" ? components.appsLayout() : null;
    if (Lua.truthy(apps)) {
      columns = apps.columns;
    } else if (page === "deck") {
      // Keep all of the API's Deck tiles visible, including the dense 192-tile case.
      columns = count <= 16 ? 4
        : (count <= 30 ? 5 : (count <= 48 ? 6 : (count <= 96 ? 8 : 16)));
    }
    const rows = Math.ceil(count / columns);
    const cellWidth = Lua.truthy(apps) ? apps.width : Math.floor((width - (columns - 1) * gap) / columns);
    const cellHeight = Lua.truthy(apps) ? apps.height : (page === "photos"
      ? Math.floor((metrics.gallery - gap) / 2)
      : Math.min(110, Math.floor((metrics.body - metrics.notice - metrics.gap - (rows - 1) * gap) / rows)));
    return {
      page: page, columns: columns, rows: rows, cellWidth: cellWidth, cellHeight: cellHeight,
      names: Lua.truthy(apps) ? apps.names : null,
      gap: Lua.truthy(apps) ? apps.gap : (width - columns * cellWidth) / (columns - 1),
    };
  }

  function grid(width, gallery, cells) {
    const lines = [];
    for (let first = 0; first < cells.length; first += gallery.columns) {
      const row = [];
      for (let index = first; index < Math.min(first + gallery.columns, cells.length); index++) {
        row.push(cells[index]);
      }
      lines.push(Env.ui.row({
        key: "grid-row-" + (first + 1), width: width, height: gallery.cellHeight, gap: gallery.gap,
        align: "start",
      }, row));
    }
    return Env.ui.column({
      key: "page-grid", width: width, gap: metrics.itemGap,
      height: gallery.rows * gallery.cellHeight + (gallery.rows - 1) * metrics.itemGap,
    }, lines);
  }

  function noticeRow(width, notice, key) {
    if (typeof notice !== "string" || notice === "") return null;
    return Env.ui.row({
      key: Lua.or_(key, "page-notice"), width: width, height: metrics.notice, gap: 6, align: "center",
      tooltip: preview(notice, 220),
    }, [
      Env.ui.glyph({ name: "info-circle", size: 14, color: "on_surface_variant" }),
      label(notice, 11, "on_surface_variant", false, width - 20),
    ]);
  }

  function steps(data, count, nav, cursorPage, apply, key, prefix) {
    const items = Lua.isTable(data.items) ? data.items : [];
    // A cursor must point at the last displayed row, never a hidden response row.
    const last = items[count - 1];
    const canNext = (data.more === true || Lua.len(items) > count) && count > 0
      && (!Lua.truthy(cursorPage) || (Lua.isTable(last) && finite(last.date) && typeof last.id === "string"));
    const stack = nav.cursors;
    const current = { offset: nav.offset, before: nav.before, beforeId: nav.beforeId };
    function copyStack(take) {
      const copy = [];
      for (let i = 0; i < take; i++) copy[i] = stack[i];
      return copy;
    }
    return components.pageSteps(stack.length + 1, function() {
      const old = stack[stack.length - 1];
      apply({
        offset: old.offset, before: old.before, beforeId: old.beforeId,
        cursors: copyStack(stack.length - 1),
      });
    }, function() {
      const cursors = copyStack(stack.length);
      cursors.push(current);
      if (Lua.truthy(cursorPage)) {
        apply({ offset: 0, before: last.date, beforeId: last.id, cursors: cursors });
      } else {
        apply({ offset: current.offset + count, cursors: cursors });
      }
    }, stack.length > 0, canNext, key, prefix);
  }

  function pageSteps(data, count, cursorPage, refresh) {
    const page = model.page, device = model.selected, key = model.pageKey, cursors = model.cursors;
    return steps(data, count, model, cursorPage, function(nav) {
      if (!Lua.truthy(model.opened) || model.page !== page || model.selected !== device || model.pageKey !== key
        || model.cursors !== cursors) return;
      model.offset = nav.offset;
      model.before = nav.before == null ? null : nav.before;
      model.beforeId = nav.beforeId == null ? null : nav.beforeId;
      model.cursors = nav.cursors;
      refresh();
    });
  }

  function render(add, online, width, data, refresh, selectNumber) {
    const page = model.page, device = model.selected, pageKey = model.pageKey;
    const dispatch = actions.bindAction("page", device);
    const actionEnabled = !Lua.truthy(actions.actionBusy("page")[0]) && (page === "deck" || Lua.truthy(online));
    const items = Lua.isTable(data.items) ? data.items : [];
    const limits = metrics.limits;
    const limit = page === "apps" ? Lua.or_(components.appsLayout().limit, limits[page]) : limits[page];
    const count = Math.min(Lua.len(items), limit);
    const gallery = count > 0 && (page === "photos" || page === "apps" || page === "deck")
      ? gridLayout(page, width, count) : null;
    const nodes = [];
    for (let index = 0; index < count; index++) {
      const item = Lua.isTable(items[index]) ? items[index] : {};
      let title = preview(item.title, 96);
      if (title === "") {
        title = page === "calls" ? preview(item.number, 96) : "";
        if (title === "") title = components.titles[page];
      }
      let subtitle = typeof item.subtitle === "string" ? item.subtitle
        : (finite(item.size) && item.size >= 0
          ? Env.noctalia.tr("common.kib", { size: Math.floor(item.size / 1024) }) : "");
      if (page === "deck") {
        title = Lua.or_(components.deckLabels[title], title);
        if (subtitle === "Main") subtitle = Env.noctalia.tr("deck.main");
      } else if (page === "calls") {
        subtitle = Lua.or_(components.directions[subtitle], subtitle);
        if (finite(item.duration) && item.duration > 0) {
          subtitle = subtitle + " · " + Env.noctalia.tr("calls.duration", {
            minutes: Math.floor(item.duration / 60), seconds: Math.floor(item.duration % 60),
          });
        }
      }
      function onClick() {
        if (!Lua.truthy(model.opened) || model.page !== page || model.selected !== device
          || model.pageKey !== pageKey || Lua.truthy(model.detail)
          || typeof item.id !== "string" || item.id === "") return;
        if (page === "photos") {
          model.detail = item;
          model.detailPart = 0;
        } else if (page === "calls") {
          if (typeof item.number === "string" && item.number !== "") return selectNumber(item.number);
          return;
        } else if (page === "deck" || page === "apps") {
          return dispatch({ action: page === "apps" ? "app" : "deck", id: item.id });
        } else {
          return;
        }
        actions.render();
      }
      const key = "page-item-" + (Lua.isNil(item.id) ? "nil" : String(item.id));
      const canPickNumber = typeof item.number === "string" && item.number !== "";
      const tileClick = page === "photos" || actionEnabled ? onClick : null;
      if (Lua.truthy(gallery)) {
        nodes[index] = cell(gallery, key, item, title, subtitle, tileClick);
      } else {
        nodes[index] = callRow(width, key, item, title, subtitle, canPickNumber ? onClick : null);
      }
    }
    if (Lua.truthy(gallery)) {
      add(grid(width, gallery, nodes));
    } else if (count > 0) {
      add(Env.ui.column({
        key: "page-list", width: width, height: count * metrics.callRow + (count - 1) * metrics.itemGap,
        gap: metrics.itemGap, align: "start",
      }, nodes));
    } else {
      add(components.pageNote(Env.noctalia.tr("common.no_items"), Env.noctalia.tr("pages." + page + "_empty"),
        "info-circle", width, 96, null, "page-empty"));
    }
    add(noticeRow(width, data.notice));
    if (page === "deck") return;

    const pagination = pageSteps(data, count, page !== "apps", refresh);
    if (page === "photos") {
      add(Env.ui.spacer({ flexGrow: 1 }));
      add(Env.ui.row({ width: width, height: metrics.pager, justify: "center" }, [pagination]));
    } else {
      return pagination;
    }
  }
  return { render: render, steps: steps, pageSteps: pageSteps, notice: noticeRow };
}