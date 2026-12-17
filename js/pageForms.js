.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "components.js" as Components

// Forms use controller-owned drafts. Only an explicit Send click can send one.
var metrics = Components.layout.page;

function create(model, components, actions) {
  function actionButton(text, enabled, onClick) {
    return Env.ui.button({
      text: text,
      controlSize: "sm",
      height: 32,
      variant: "primary",
      enabled: enabled === true,
      onClick: enabled === true ? onClick : null,
    });
  }

  function fieldRow(key, width, children) {
    return Env.ui.row({
      key: key, width: width, height: metrics.toolbar, gap: 8, paddingH: 8,
      align: "center", radius: 10, fill: Palette.color("raised", 0.72),
    }, children);
  }

  function input(props) {
    props.controlSize = "sm";
    props.height = 32;
    props.flexGrow = 1;
    return Env.ui.input(props);
  }

  function composer(width, online, data) {
    const thread = model.thread, device = model.selected;
    const isNew = thread.id === "";
    const draftKey = Lua.or_(device, "none") + "|" + (isNew ? "new" : thread.id);
    const draft = Lua.or_(model.pageDrafts[draftKey], "");
    const revision = Lua.or_(model.pageDraftRevisions[draftKey], 0);
    const dispatch = actions.bindAction("page", device);
    const [waiting, waitingFor] = actions.actionBusy("page");
    function editingThread() {
      return Lua.truthy(model.opened) && model.page === "messages" && model.selected === device && model.thread === thread
        && Lua.or_(model.pageDraftRevisions[draftKey], 0) === revision;
    }
    function messagePayload(text, view) {
      if (typeof text !== "string" || text.length > 4096 || !/\S/.test(text)) return null;
      if (!isNew && (!Lua.truthy(view) || view.reply !== true)) return null;
      if (thread.kind === "chat") {
        if (thread.id.slice(0, 5) === "chat:") {
          return { action: "reply", id: thread.id, text: text };
        }
        return null;
      }
      const recipients = isNew ? [model.recipient] : thread.addresses;
      if (thread.kind !== "sms" || !Array.isArray(recipients) || recipients.length === 0 || recipients.length > 10) return null;
      for (const address of recipients) {
        if (typeof address !== "string" || address.length > 128 || !/\S/.test(address) || /[\x00-\x1f\x7f]/.test(address)) return null;
      }
      return { action: "sms", id: thread.id, text: text, recipients: recipients };
    }
    const canSend = Lua.truthy(online) && !Lua.truthy(waiting) && messagePayload(draft, data) !== null;
    const sendingMessage = waitingFor === "sms" || waitingFor === "reply";
    return fieldRow("message-composer", width, [
      components.iconBadge("message", 28, "on_surface_variant", "transparent", 18),
      input({
        key: "message-draft-" + draftKey + "-" + revision,
        value: draft,
        placeholder: Env.noctalia.tr("messages.draft"),
        onChange: function(value) {
          if (!editingThread()) return;
          model.pageDrafts[draftKey] = value;
          actions.render();
        },
      }),
      components.smallButton(Env.noctalia.tr("common.clear"), function() {
        if (!editingThread()) return;
        model.pageDrafts[draftKey] = "";
        model.pageDraftRevisions[draftKey] = revision + 1;
        actions.render();
      }, !Lua.truthy(waiting)),
      actionButton(Env.noctalia.tr(sendingMessage ? "common.sending" : "common.send"), canSend, function() {
        if (!editingThread()) return;
        const live = Lua.truthy(model.pageView) ? model.pageView.data : null;
        const payload = messagePayload(model.pageDrafts[draftKey], live);
        if (Lua.truthy(payload)) dispatch(payload);
      }),
    ]);
  }

  function recipient(width) {
    const device = model.selected, thread = model.thread;
    return fieldRow("recipient-toolbar", width, [
      components.iconBadge("phone", 28, "on_surface_variant", "transparent", 18),
      input({
        key: "sms-recipient-" + (Lua.isNil(device) ? "nil" : String(device)),
        value: model.recipient,
        placeholder: Env.noctalia.tr("messages.recipient"),
        onChange: function(value) {
          if (!Lua.truthy(model.opened) || model.page !== "messages" || model.selected !== device
            || model.thread !== thread) return;
          model.recipient = value;
          actions.render();
        },
      }),
    ]);
  }

  function appSearch(width, refresh, pagination) {
    function findApps() {
      model.search = model.searchDraft;
      model.offset = 0;
      model.cursors = [];
      refresh();
    }
    const controls = [
      components.iconBadge("search", 28, "on_surface_variant", "transparent", 18),
      input({
        key: "app-search",
        value: model.searchDraft,
        placeholder: Env.noctalia.tr("apps.search"),
        onChange: function(value) {
          model.searchDraft = value;
        },
        onSubmit: findApps,
      }),
      components.smallButton(Env.noctalia.tr("common.search"), findApps),
    ];
    if (Lua.truthy(pagination)) controls.push(pagination);
    return fieldRow("app-toolbar", width, controls);
  }

  function photoAlbums(width, data, refresh) {
    if (!Lua.truthy(data) || !Lua.isTable(data.albums)) {
      return null;
    }
    const options = [Env.noctalia.tr("photos.all_albums")], ids = [false];
    let selectedIndex = 0;
    for (let index = 0; index < Lua.len(data.albums); index++) {
      const album = data.albums[index];
      if (Lua.isTable(album) && typeof album.id === "string") {
        options.push(Lua.or_(album.name, album.id));
        ids.push(album.id);
        if (album.id === model.album) {
          selectedIndex = options.length - 1;
        }
      }
    }
    return Env.ui.row({ key: "album-toolbar", width: width, height: metrics.toolbar, gap: 8, align: "center" }, [
      Env.ui.select({
        key: "photo-album",
        options: options,
        selectedIndex: selectedIndex,
        controlSize: "sm",
        width: 264,
        height: 36,
        onChange: function(value) {
          // Noctalia sends zero-based indices; JavaScript arrays use them directly.
          model.album = Lua.or_(ids[Number(value) || 0], null);
          model.before = null;
          model.beforeId = null;
          model.offset = 0;
          model.cursors = [];
          refresh();
        },
      }),
    ]);
  }

  return {
    composer: composer, recipient: recipient,
    appSearch: appSearch, photoAlbums: photoAlbums,
  };
}