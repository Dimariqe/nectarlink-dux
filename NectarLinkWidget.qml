import QtQuick
import qs.Common
import qs.Widgets
import qs.DCommon.Widgets
import qs.Modules.Plugins

// Bar/dock pill (port of widget.luau) and the NectarLink panel popout. All
// state comes from the daemon surface; this file sends no requests itself.
PluginComponent {
    id: root

    property var popoutService: null

    readonly property var service: pluginService && pluginId ? (pluginService.pluginDaemonInstances[pluginId] || null) : null
    readonly property var snapshot: service ? service.snapshot : null
    readonly property var phone: {
        const devices = snapshot && Array.isArray(snapshot.devices) ? snapshot.devices : [];
        for (const device of devices) {
            if (device && device.online)
                return device;
        }
        return null;
    }
    readonly property var battery: phone && phone.battery && typeof phone.battery === "object" ? phone.battery : null
    readonly property bool hasLevel: battery !== null && battery.level !== undefined && battery.level !== null

    function setting(key, fallback) {
        const value = pluginData ? pluginData[key] : undefined;
        return typeof value === "boolean" ? value : fallback;
    }

    readonly property bool showPercentage: setting("show_percentage", true)
    readonly property bool showCharging: setting("show_charging", true)
    readonly property bool showName: setting("show_name", false)
    readonly property bool hideOffline: setting("hide_offline", false)
    readonly property color pillColor: phone ? Theme.widgetTextColor : Theme.outlineVariant

    onServiceChanged: {
        if (service)
            service.registerWidget(root);
    }

    Component.onDestruction: {
        if (service)
            service.unregisterWidget(root);
    }

    Binding {
        target: root
        property: "_visibilityOverride"
        value: true
        when: root.hideOffline && root.phone === null
    }

    Binding {
        target: root
        property: "_visibilityOverrideValue"
        value: false
        when: root.hideOffline && root.phone === null
    }

    pillRightClickAction: () => root.triggerPopout()

    component PillContent: Item {
        id: pill
        property bool vertical: false
        implicitWidth: layout.implicitWidth
        implicitHeight: layout.implicitHeight

        Grid {
            id: layout
            anchors.centerIn: parent
            columns: pill.vertical ? 1 : 4
            rows: pill.vertical ? 4 : 1
            spacing: 5
            horizontalItemAlignment: Grid.AlignHCenter
            verticalItemAlignment: Grid.AlignVCenter

            DIcon {
                name: "smartphone"
                size: root.iconSize
                color: root.pillColor
            }

            DIcon {
                visible: root.hasLevel && root.battery.charging === true && root.showCharging
                name: "battery_charging_full"
                size: root.iconSize - 2
                color: Theme.primary
            }

            StyledText {
                visible: root.hasLevel && root.showPercentage
                text: root.hasLevel ? String(root.battery.level) + "%" : ""
                font.pixelSize: Theme.barTextSize(root.barThickness, root.barConfig?.fontScale, root.barConfig?.maximizeWidgetText)
                color: root.pillColor
                elide: Text.ElideRight
                width: Math.min(implicitWidth, 48)
            }

            StyledText {
                visible: root.phone !== null && root.showName && !pill.vertical
                text: root.phone ? (root.phone.name || "") : ""
                font.pixelSize: Theme.barTextSize(root.barThickness, root.barConfig?.fontScale, root.barConfig?.maximizeWidgetText)
                color: root.pillColor
                elide: Text.ElideRight
                width: Math.min(implicitWidth, 160)
            }
        }
    }

    horizontalBarPill: Component {
        PillContent {}
    }

    verticalBarPill: Component {
        PillContent {
            vertical: true
        }
    }

    // Matches the Noctalia panel: 1104×560 outer, 16 px host padding.
    readonly property int frameWidth: 1072
    readonly property int frameHeight: 528

    popoutWidth: frameWidth + 2 * PopoutMetrics.contentPadding
    popoutHeight: frameHeight + 2 * PopoutMetrics.contentPadding

    popoutContent: Component {
        Item {
            id: panelRoot

            property var closePopout: null
            property var parentPopout: null
            readonly property bool shown: parentPopout ? parentPopout.shouldBeVisible : false

            implicitWidth: root.frameWidth
            implicitHeight: root.frameHeight

            onShownChanged: {
                if (!root.service)
                    return;
                if (shown)
                    root.service.panelOpened();
                else
                    root.service.panelClosed();
            }

            Component.onCompleted: {
                if (shown && root.service)
                    root.service.panelOpened();
            }

            Connections {
                target: root.service
                function onClosePanelRequested() {
                    if (panelRoot.shown)
                        root.closePopout();
                }
            }

            DTooltipV2 {
                id: panelTooltip
                multiline: true
            }

            UiNode {
                width: implicitWidth
                height: implicitHeight
                node: root.service ? root.service.panelTree : null
                host: root.service
                tooltip: panelTooltip
            }
        }
    }
}