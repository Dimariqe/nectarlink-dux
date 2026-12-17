.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette

// Guide topics are local UI state; switching a topic does not read the phone.
var topics = [
  ["panel", "home", [
    ["widget", "device-mobile"], ["home", "home"], ["settings", "settings"], ["device", "devices"],
  ]],
  ["sections", "apps", [
    ["messages", "message"], ["calls", "phone"], ["photos", "photo"], ["deck", "puzzle"],
  ]],
  ["help", "info-circle", [
    ["connection", "wifi"], ["history", "message"], ["unconfirmed", "info-circle"], ["preview", "photo"],
  ]],
  ["cache", "clock", [
    ["navigation", "history"], ["refresh", "refresh"], ["reload", "info-circle"], ["search", "search"],
  ]],
  ["compatibility", "device-mobile", [
    ["api", "device-mobile"], ["niri", "info-circle"], ["checks", "settings"], ["theme", "palette"],
  ]],
];

function render(model, components, actions, width) {
  const railWidth = 220, gap = 10, padding = 10;
  const noteWidth = width - railWidth - gap;
  // Four short notes use the space without making the topic rail grow.
  const noteHeight = 98, railHeight = 314;
  const topic = topics[model.guideTopic - 1][2];
  const height = topic.length * noteHeight + (topic.length - 1) * gap;
  const tabWidth = railWidth - 2 * padding;
  const tabs = [components.label(Env.noctalia.tr("guide.topics"), 12, "on_surface_variant", true, tabWidth)];
  for (let index = 0; index < topics.length; index++) {
    const topic = topics[index];
    tabs.push(Env.ui.button({
      key: "guide-tab-" + (index + 1),
      text: Env.noctalia.tr("guide." + topic[0]),
      glyph: topic[1],
      glyphSize: 17,
      width: tabWidth,
      height: 36,
      contentAlign: "start",
      variant: model.guideTopic === index + 1 ? "primary" : "ghost",
      onClick: function() {
        model.guideTopic = index + 1;
        actions.render();
      },
    }));
  }
  tabs.push(Env.ui.box({ width: tabWidth, height: 1, fill: Palette.color("muted_border", 0.55) }));
  tabs.push(Env.ui.button({
    key: "help-releases", glyph: "external-link", glyphSize: 16,
    text: Env.noctalia.tr("setup.instructions"), tooltip: Env.noctalia.tr("common.releases_help"),
    width: tabWidth, height: 36, variant: "ghost", contentAlign: "start",
    onClick: function() {
      actions.send("open_releases");
    },
  }));
  const notes = [];
  for (const definition of topic) {
    const note = definition[0], glyph = definition[1];
    const key = "guide." + note;
    notes.push(components.pageNote(
      Env.noctalia.tr(key + ".title"), Env.noctalia.tr(key + ".body"), glyph,
      noteWidth, noteHeight, null, "guide-note-" + note
    ));
  }
  return Env.ui.row({ key: "guide-layout", width: width, height: height, gap: gap, align: "start" }, [
    Env.ui.column({
      key: "guide-topics", width: railWidth, height: railHeight, padding: padding, gap: 8,
      align: "start", radius: 12, fill: Palette.color("raised", 0.72),
    }, tabs),
    Env.ui.column({ key: "guide-notes", width: noteWidth, height: height, gap: gap }, notes),
  ]);
}