.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "palette.js" as Palette
.import "components.js" as Components

// The bar opens a dashboard, not a second application window. No title bar is needed.
var geometry = Components.layout;

function create(model, components, actions) {
    function settingsButton() {
        return Env.ui.button({
            key: "plugin-settings", glyph: "settings", glyphSize: 18, variant: "ghost",
            width: 36, height: 36, tooltip: Env.noctalia.tr("common.settings"),
            onClick: function() { Env.noctalia.openSettings(); }
        });
    }
    function navigation() {
        const items = [];
        for (const entry of [
            ["home", "home"], ["messages", "message"], ["calls", "phone"], ["photos", "photo"],
            ["apps", "apps"], ["deck", "puzzle"], ["guide", "book"]
        ]) {
            const page = entry[0], glyph = entry[1];
            items.push(Env.ui.button({
                key: "nav-" + page, glyph: glyph, glyphSize: 19, width: 36, height: 36,
                variant: model.page === page ? "primary" : "ghost", tooltip: components.titles[page],
                onClick: function() { actions.navigate(page); }
            }));
        }
        items.push(Env.ui.box({width: 28, height: 1, fill: Palette.color("muted_border", 0.55)}));
        items.push(Env.ui.spacer({flexGrow: 1}));
        items.push(settingsButton());
        return Env.ui.column({
            key: "navigation", gap: 6, padding: 8, width: geometry.navigationWidth,
            height: geometry.bodyHeight, radius: 14, align: "center", fill: Palette.color("card", 0.72)
        }, items);
    }
    function renderFrame(content) {
        if (components.setting("panel_navigation")) content.unshift(navigation());
        model.renderedTree = Env.ui.column({
            key: "panel-layout", width: geometry.frameWidth, height: geometry.frameHeight,
            padding: geometry.framePadding, align: "start"
        }, [
            Env.ui.row({
                key: "dashboard", width: geometry.bodyWidth, height: geometry.bodyHeight,
                gap: geometry.gap, align: "start"
            }, content)
        ]);
        Env.noctalia.panelRender(model.renderedTree);
    }
    return {render: renderFrame, settingsButton: settingsButton};
}
