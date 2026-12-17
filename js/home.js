.pragma library
.import "env.js" as Env
.import "lua.js" as Lua
.import "components.js" as Components
.import "homeDevice.js" as HomeDevice
.import "homeActions.js" as HomeActions
.import "homeActivity.js" as HomeActivity
.import "homeSetup.js" as HomeSetup

// The two Home columns stay independent: live activity never hides the controls.
var geometry = Components.layout;
var gap = 8;

function create(model, components, actions, controls, frame) {
    const setting = components.setting;
    function render(context) {
        const phone = context.phone;
        if (Lua.truthy(context.ready) && Lua.truthy(phone)) model.connectedOnce = true;
        const settingsButton = !setting("panel_navigation") ? frame.settingsButton() : null;
        // Keep first-run guidance out of the normal layout, including on brief
        // disconnects after a phone has already been seen.
        if ((!Lua.truthy(context.ready) && !Lua.truthy(model.connectedOnce))
                || (Lua.truthy(context.ready) && !Lua.truthy(phone))) {
            frame.render([HomeSetup.render(context, geometry.bodyHeight, model, components, actions, settingsButton)]);
            return;
        }
        const showNotifications = setting("panel_notifications"), showTimeline = setting("panel_timeline");
        const sidebar = showNotifications || showTimeline;
        const mainWidth = context.width - (sidebar ? geometry.activityWidth + geometry.gap : 0);
        const left = [HomeDevice.render(context, mainWidth, model, components, actions)];
        let usedHeight = HomeDevice.height;
        if (setting("panel_actions")) {
            const [primary, secondary, height] = HomeActions.render(context, mainWidth, model, components, actions);
            left.push(primary, secondary);
            usedHeight += height + 2 * gap;
        }
        if (setting("panel_controls")) {
            const available = geometry.bodyHeight - usedHeight - gap;
            left.push(controls.render(phone, context.online, mainWidth, Math.min(190, available), settingsButton));
        } else if (Lua.truthy(settingsButton)) {
            left.push(Env.ui.spacer({flexGrow: 1}));
            left.push(Env.ui.row({width: mainWidth, height: 36}, [settingsButton]));
        }
        const content = [
            Env.ui.column({key: "content", width: mainWidth, height: geometry.bodyHeight, gap: gap}, left)
        ];
        if (sidebar) {
            content.push(HomeActivity.render(context, geometry.activityWidth, geometry.bodyHeight,
                showNotifications, showTimeline, model, components, actions));
        }
        frame.render(content);
    }
    return {render: render};
}
