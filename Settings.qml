import QtQuick
import qs.Common
import qs.Modules.Plugins

PluginSettings {
    id: root

    pluginId: "nectarLink"

    Translations {
        id: t
        directory: root.pluginService ? root.pluginService.getPluginPath(root.pluginId) : ""
        Component.onCompleted: ensureLoaded()
        onDirectoryChanged: ensureLoaded()
    }

    function tr(key) {
        t.revision;
        return t.tr(key);
    }

    ToggleSetting {
        settingKey: "show_percentage"
        label: root.tr("settings.show_percentage")
        defaultValue: true
    }

    ToggleSetting {
        settingKey: "show_charging"
        label: root.tr("settings.show_charging")
        defaultValue: true
    }

    ToggleSetting {
        settingKey: "show_name"
        label: root.tr("settings.show_name")
        defaultValue: false
    }

    ToggleSetting {
        settingKey: "hide_offline"
        label: root.tr("settings.hide_offline")
        defaultValue: false
    }

    ToggleSetting {
        settingKey: "panel_battery"
        label: root.tr("settings.panel_battery")
        defaultValue: true
    }

    ToggleSetting {
        settingKey: "panel_controls"
        label: root.tr("settings.panel_controls")
        defaultValue: true
    }

    ToggleSetting {
        settingKey: "panel_actions"
        label: root.tr("settings.panel_actions")
        defaultValue: true
    }

    ToggleSetting {
        settingKey: "panel_timeline"
        label: root.tr("settings.panel_timeline")
        defaultValue: true
    }

    ToggleSetting {
        settingKey: "panel_notifications"
        label: root.tr("settings.panel_notifications")
        defaultValue: true
    }

    ToggleSetting {
        settingKey: "panel_navigation"
        label: root.tr("settings.panel_navigation")
        defaultValue: true
    }

    SelectionSetting {
        settingKey: "apps_display"
        label: root.tr("settings.apps_display")
        options: [
            {
                "label": root.tr("settings.apps_icons_text"),
                "value": "icons_text"
            },
            {
                "label": root.tr("settings.apps_icons"),
                "value": "icons"
            }
        ]
        defaultValue: "icons_text"
    }

    StringSetting {
        settingKey: "executable"
        label: root.tr("settings.executable")
        placeholder: "/path/to/NectarLink.AppImage"
        defaultValue: ""
    }
}