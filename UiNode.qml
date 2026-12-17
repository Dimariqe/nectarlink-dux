import QtQuick
import Quickshell.Widgets
import qs.Common
import qs.DCommon.Widgets
import "js/icons.js" as Icons

// Renders one node of the plain ui.* tree built by js/*.js. Containers keep
// their child items while the child count is unchanged, so text fields keep
// focus and caret across re-renders; an input is reseeded only when its key
// changes (the Noctalia semantics the ported UI relies on).
Item {
    id: root

    property var node: null
    property var host: null
    property var tooltip: null

    readonly property string kind: node && node.type ? node.type : ""
    readonly property var p: node && node.props ? node.props : ({})
    readonly property real flexGrow: p.flexGrow || 0
    readonly property bool hasWidth: typeof p.width === "number"
    readonly property bool hasHeight: typeof p.height === "number"

    visible: p.visible !== false
    opacity: typeof p.opacity === "number" ? p.opacity : 1
    implicitWidth: loader.item ? loader.item.implicitWidth : 0
    implicitHeight: loader.item ? loader.item.implicitHeight : 0

    function resolve(token) {
        if (token === undefined || token === null || token === "" || token === "transparent")
            return "transparent";
        let name = String(token);
        let alpha = 1;
        const slash = name.lastIndexOf("/");
        if (slash > 0) {
            const value = parseFloat(name.slice(slash + 1));
            if (!isNaN(value)) {
                alpha = value;
                name = name.slice(0, slash);
            }
        }
        let base;
        switch (name) {
        case "on_surface":
            base = Theme.surfaceText;
            break;
        case "on_surface_variant":
            base = Theme.surfaceVariantText;
            break;
        case "primary":
            base = Theme.primary;
            break;
        case "on_primary":
            base = Theme.primaryText;
            break;
        case "secondary":
            base = Theme.secondary;
            break;
        case "error":
            base = Theme.error;
            break;
        case "card":
            base = Theme.surfaceContainer;
            break;
        case "raised":
            base = Theme.surfaceContainerHigh;
            break;
        case "muted_border":
            base = Theme.outlineVariant;
            break;
        case "surface":
            base = Theme.surface;
            break;
        default:
            base = name.startsWith("#") ? name : Theme.surfaceText;
        }
        const c = Qt.color(base);
        return Qt.rgba(c.r, c.g, c.b, c.a * alpha);
    }

    // Visible text of this node and its descendants (labels and button captions).
    function visibleTexts(n, out) {
        if (!n || !n.props || n.props.visible === false)
            return out;
        if ((n.type === "label" || n.type === "button") && typeof n.props.text === "string" && n.props.text !== "")
            out.push(n.props.text.trim());
        for (const child of n.children || [])
            visibleTexts(child, out);
        return out;
    }

    // A tooltip that only repeats a caption already on screen adds nothing.
    function duplicatesCaption(text) {
        const wanted = text.trim();
        for (const shown of visibleTexts(node, [])) {
            if (shown === wanted)
                return true;
            if (shown.endsWith("…") && wanted.startsWith(shown.slice(0, -1)))
                return true;
        }
        return false;
    }

    function showTooltip(item) {
        if (tooltip && typeof p.tooltip === "string" && p.tooltip !== "" && !duplicatesCaption(p.tooltip))
            tooltip.show(p.tooltip, item);
    }

    function hideTooltip() {
        if (tooltip)
            tooltip.hide();
    }

    Loader {
        id: loader
        anchors.fill: parent
        sourceComponent: {
            switch (root.kind) {
            case "row":
            case "column":
                return containerComponent;
            case "label":
                return labelComponent;
            case "glyph":
                return glyphComponent;
            case "button":
                return buttonComponent;
            case "input":
                return inputComponent;
            case "select":
                return selectComponent;
            case "toggle":
                return toggleComponent;
            case "image":
                return imageComponent;
            case "progress":
                return progressComponent;
            case "box":
                return boxComponent;
            case "spacer":
                return spacerComponent;
            default:
                return null;
            }
        }
    }

    // ---- containers ----
    Component {
        id: containerComponent

        Rectangle {
            id: box

            readonly property bool horizontal: root.kind === "row"
            readonly property real padLeft: root.p.paddingH ?? root.p.padding ?? 0
            readonly property real padTop: root.p.paddingV ?? root.p.padding ?? 0
            readonly property real gap: root.p.gap || 0
            property real contentWidth: 0
            property real contentHeight: 0

            color: root.resolve(root.p.fill)
            radius: root.p.radius || 0
            border.width: root.p.border ? (root.p.borderWidth || 1) : 0
            border.color: root.p.border ? root.resolve(root.p.border) : "transparent"
            implicitWidth: root.hasWidth ? root.p.width : contentWidth + 2 * padLeft
            implicitHeight: root.hasHeight ? root.p.height : contentHeight + 2 * padTop

            onWidthChanged: scheduleLayout()
            onHeightChanged: scheduleLayout()
            onGapChanged: scheduleLayout()

            property bool layoutQueued: false
            function scheduleLayout() {
                if (layoutQueued)
                    return;
                layoutQueued = true;
                Qt.callLater(safeRelayout);
            }

            // A child row/column without its own cross size fills the cross axis when
            // it has a growing child, or is a centered column (Noctalia stretches those).
            function stretches(item) {
                if (!item || (item.kind !== "row" && item.kind !== "column"))
                    return false;
                if (box.horizontal ? item.hasHeight : item.hasWidth)
                    return false;
                const sameAxis = (item.kind === "row") === box.horizontal;
                if (!box.horizontal && item.kind === "column" && item.p.align === "center")
                    return true;
                if (sameAxis)
                    return false;
                const kids = item.node && item.node.children ? item.node.children : [];
                for (const kid of kids) {
                    if (kid && kid.props && kid.props.flexGrow > 0)
                        return true;
                }
                return false;
            }

            // Deferred calls can outlive a node whose type changed; skip those.
            function safeRelayout() {
                try {
                    relayout();
                } catch (e) {}
            }

            function relayout() {
                layoutQueued = false;
                const kids = [];
                for (let i = 0; i < repeater.count; i++) {
                    const holder = repeater.itemAt(i);
                    if (!holder)
                        continue;
                    if (holder.item && holder.item.visible)
                        kids.push(holder);
                    else {
                        holder.width = 0;
                        holder.height = 0;
                    }
                }
                const h = horizontal;
                const fixedMain = h ? root.hasWidth : root.hasHeight;
                const innerMain = (h ? width : height) - 2 * (h ? padLeft : padTop);
                const innerCross = (h ? height : width) - 2 * (h ? padTop : padLeft);
                let baseSum = 0;
                let crossMax = 0;
                let grow = 0;
                const bases = [];
                for (const holder of kids) {
                    const item = holder.item;
                    const g = fixedMain && item.flexGrow > 0 ? item.flexGrow : 0;
                    const ownMain = h ? (item.hasWidth ? item.p.width : item.implicitWidth) : (item.hasHeight ? item.p.height : item.implicitHeight);
                    const base = g > 0 ? (h ? (item.hasWidth ? item.p.width : 0) : (item.hasHeight ? item.p.height : 0)) : ownMain;
                    bases.push(base);
                    baseSum += base;
                    grow += g;
                    const cross = h ? (item.hasHeight ? item.p.height : item.implicitHeight) : (item.hasWidth ? item.p.width : item.implicitWidth);
                    crossMax = Math.max(crossMax, cross);
                }
                const gaps = Math.max(0, kids.length - 1) * gap;
                const natural = baseSum + gaps;
                if (h) {
                    contentWidth = natural;
                    contentHeight = crossMax;
                } else {
                    contentHeight = natural;
                    contentWidth = crossMax;
                }
                const extra = fixedMain ? innerMain - natural : 0;
                let offset = 0;
                let spacing = gap;
                const justify = root.p.justify || "start";
                if (grow === 0 && extra > 0) {
                    if (justify === "center")
                        offset = extra / 2;
                    else if (justify === "end")
                        offset = extra;
                    else if (justify === "space_between" && kids.length > 1)
                        spacing = gap + extra / (kids.length - 1);
                }
                const align = root.p.align || "start";
                const crossSpace = Math.max(innerCross, 0);
                let pos = (h ? padLeft : padTop) + offset;
                for (let i = 0; i < kids.length; i++) {
                    const holder = kids[i];
                    const item = holder.item;
                    let main = bases[i];
                    if (grow > 0 && item.flexGrow > 0)
                        main += Math.max(0, extra) * item.flexGrow / grow;
                    let cross = h ? (item.hasHeight ? item.p.height : item.implicitHeight) : (item.hasWidth ? item.p.width : item.implicitWidth);
                    if (stretches(item))
                        cross = Math.max(cross, crossSpace);
                    let crossPos = h ? padTop : padLeft;
                    if (align === "center")
                        crossPos += (crossSpace - cross) / 2;
                    else if (align === "end")
                        crossPos += crossSpace - cross;
                    main = Math.max(0, Math.round(main));
                    cross = Math.max(0, Math.round(cross));
                    if (h) {
                        holder.x = Math.round(pos);
                        holder.y = Math.round(crossPos);
                        holder.width = main;
                        holder.height = cross;
                    } else {
                        holder.x = Math.round(crossPos);
                        holder.y = Math.round(pos);
                        holder.width = cross;
                        holder.height = main;
                    }
                    pos += main + spacing;
                }
            }

            Repeater {
                id: repeater
                model: root.node && root.node.children ? root.node.children.length : 0
                onItemAdded: box.scheduleLayout()
                onItemRemoved: box.scheduleLayout()

                delegate: Loader {
                    id: holder
                    required property int index
                    source: Qt.resolvedUrl("UiNode.qml")
                    onLoaded: {
                        item.host = Qt.binding(() => root.host);
                        item.tooltip = Qt.binding(() => root.tooltip);
                        item.node = Qt.binding(() => root.node && root.node.children ? (root.node.children[holder.index] || null) : null);
                        box.scheduleLayout();
                    }
                    Connections {
                        target: holder.item
                        function onImplicitWidthChanged() {
                            box.scheduleLayout();
                        }
                        function onImplicitHeightChanged() {
                            box.scheduleLayout();
                        }
                        function onVisibleChanged() {
                            box.scheduleLayout();
                        }
                        function onPChanged() {
                            box.scheduleLayout();
                        }
                    }
                }
            }

            Connections {
                target: root
                function onPChanged() {
                    box.scheduleLayout();
                }
            }

            MouseArea {
                id: area
                anchors.fill: parent
                z: -1
                enabled: !!root.p.onClick || !!root.p.tooltip || !!root.p.onHover
                hoverEnabled: true
                acceptedButtons: root.p.onClick ? Qt.LeftButton : Qt.NoButton
                cursorShape: root.p.onClick ? Qt.PointingHandCursor : Qt.ArrowCursor
                onEntered: {
                    root.showTooltip(box);
                    if (root.p.onHover && root.host && root.host.panel)
                        root.host.panel.onTileHover("true", root.p.key);
                }
                onExited: {
                    root.hideTooltip();
                    if (root.p.onHover && root.host && root.host.panel)
                        root.host.panel.onTileHover("false", root.p.key);
                }
                onClicked: {
                    root.hideTooltip();
                    if (typeof root.p.onClick === "function")
                        root.p.onClick();
                }
            }

            Rectangle {
                anchors.fill: parent
                radius: box.radius
                z: -1
                color: Theme.surfaceText
                opacity: area.containsMouse && root.p.onClick && !root.p.onHover ? 0.06 : 0
            }
        }
    }

    // ---- leaves ----
    Component {
        id: labelComponent

        Item {
            readonly property real maxWidth: typeof root.p.maxWidth === "number" ? root.p.maxWidth : 100000
            readonly property int maxLines: root.p.maxLines || 1
            implicitWidth: Math.min(Math.ceil(labelText.implicitWidth), maxWidth)
            implicitHeight: root.hasHeight ? root.p.height : labelText.implicitHeight

            StyledText {
                id: labelText
                width: parent.width
                anchors.verticalCenter: parent.verticalCenter
                text: root.p.text === undefined || root.p.text === null ? "" : String(root.p.text)
                textFormat: Text.PlainText
                font.pixelSize: root.p.fontSize || 12
                font.weight: root.p.fontWeight === "bold" ? Font.Bold : Font.Normal
                color: root.resolve(root.p.color || "on_surface")
                elide: Text.ElideRight
                wrapMode: parent.maxLines > 1 ? Text.Wrap : Text.NoWrap
                maximumLineCount: parent.maxLines
                horizontalAlignment: root.p.textAlign === "center" ? Text.AlignHCenter : (root.p.textAlign === "end" ? Text.AlignRight : Text.AlignLeft)
            }
        }
    }

    Component {
        id: glyphComponent

        Item {
            readonly property real side: root.p.size || 18
            implicitWidth: side
            implicitHeight: side

            DIcon {
                anchors.centerIn: parent
                name: Icons.material(root.p.name)
                size: parent.side
                color: root.resolve(root.p.color || "on_surface")
            }
        }
    }

    Component {
        id: buttonComponent

        Rectangle {
            id: button

            readonly property bool active: root.p.enabled !== false
            readonly property string variant: root.p.variant || "secondary"
            readonly property bool hasText: typeof root.p.text === "string" && root.p.text !== ""
            readonly property bool hasGlyph: typeof root.p.glyph === "string" && root.p.glyph !== ""
            readonly property color foreground: variant === "primary" ? Theme.primaryText : (variant === "secondary" ? Theme.surfaceText : Theme.surfaceText)

            implicitWidth: root.hasWidth ? root.p.width : (hasText ? content.implicitWidth + 24 : 32)
            implicitHeight: root.hasHeight ? root.p.height : (root.p.controlSize === "sm" ? 32 : 36)
            radius: Math.min(height / 2, 10)
            color: variant === "primary" ? Theme.primary : (variant === "secondary" ? Theme.secondaryContainer : "transparent")
            border.width: variant === "outline" ? 1 : 0
            border.color: Theme.outlineVariant
            opacity: active ? 1 : 0.45

            Rectangle {
                anchors.fill: parent
                radius: parent.radius
                color: button.foreground
                opacity: buttonArea.pressed ? 0.14 : (buttonArea.containsMouse && button.active ? 0.08 : 0)
            }

            Row {
                id: content
                spacing: 6
                x: root.p.contentAlign === "start" ? 10 : Math.round((parent.width - width) / 2)
                anchors.verticalCenter: parent.verticalCenter

                DIcon {
                    visible: button.hasGlyph
                    anchors.verticalCenter: parent.verticalCenter
                    name: Icons.material(root.p.glyph)
                    size: root.p.glyphSize || 17
                    color: button.foreground
                }

                StyledText {
                    visible: button.hasText
                    anchors.verticalCenter: parent.verticalCenter
                    text: button.hasText ? root.p.text : ""
                    textFormat: Text.PlainText
                    font.pixelSize: root.p.fontSize || 12
                    font.weight: Font.Medium
                    color: button.foreground
                    elide: Text.ElideRight
                    width: Math.min(implicitWidth, Math.max(0, button.width - 20 - (button.hasGlyph ? (root.p.glyphSize || 17) + 6 : 0)))
                }
            }

            MouseArea {
                id: buttonArea
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: button.active ? Qt.PointingHandCursor : Qt.ArrowCursor
                onEntered: root.showTooltip(button)
                onExited: root.hideTooltip()
                onClicked: {
                    root.hideTooltip();
                    if (button.active && typeof root.p.onClick === "function")
                        root.p.onClick();
                }
            }
        }
    }

    Component {
        id: inputComponent

        Rectangle {
            id: field

            property var seededKey: undefined
            readonly property bool active: root.p.enabled !== false

            implicitWidth: root.hasWidth ? root.p.width : 120
            implicitHeight: root.hasHeight ? root.p.height : 32
            radius: 8
            color: Theme.surfaceContainerHighest
            border.width: 1
            border.color: textInput.activeFocus ? Theme.primary : Theme.outlineVariant
            opacity: active ? 1 : 0.6

            function seed() {
                const key = root.p.key === undefined ? "" : root.p.key;
                if (seededKey === key)
                    return;
                seededKey = key;
                textInput.text = root.p.value === undefined || root.p.value === null ? "" : String(root.p.value);
            }

            Component.onCompleted: seed()

            Connections {
                target: root
                function onPChanged() {
                    field.seed();
                }
            }

            TextInput {
                id: textInput
                anchors.fill: parent
                anchors.leftMargin: 10
                anchors.rightMargin: 10
                verticalAlignment: TextInput.AlignVCenter
                clip: true
                readOnly: !field.active
                color: Theme.surfaceText
                selectionColor: Theme.primary
                selectedTextColor: Theme.primaryText
                font.pixelSize: 13
                font.family: Theme.fontFamily
                selectByMouse: true
                onTextEdited: {
                    if (typeof root.p.onChange === "function")
                        root.p.onChange(text);
                }
                onAccepted: {
                    if (typeof root.p.onSubmit === "function")
                        root.p.onSubmit(text);
                }
            }

            StyledText {
                anchors.fill: textInput
                verticalAlignment: Text.AlignVCenter
                visible: textInput.text === "" && !textInput.inputMethodComposing
                text: root.p.placeholder || ""
                textFormat: Text.PlainText
                font.pixelSize: 13
                color: Theme.surfaceVariantText
                elide: Text.ElideRight
            }
        }
    }

    Component {
        id: selectComponent

        DDropdown {
            readonly property var labels: Array.isArray(root.p.options) ? root.p.options.map(String) : []
            readonly property real fieldWidth: root.hasWidth ? root.p.width : 200
            implicitWidth: fieldWidth
            compactMode: true
            showLabel: true
            dropdownWidth: fieldWidth
            options: labels
            // Index values keep duplicate labels distinct.
            optionValues: labels.map((label, index) => String(index))
            currentValue: String(root.p.selectedIndex || 0)
            onValueChanged: value => {
                const index = parseInt(value);
                if (!isNaN(index) && index !== (root.p.selectedIndex || 0) && typeof root.p.onChange === "function")
                    root.p.onChange(String(index));
            }
        }
    }

    Component {
        id: toggleComponent

        Item {
            implicitWidth: root.hasWidth ? root.p.width : 44
            implicitHeight: root.hasHeight ? root.p.height : 24

            DToggle {
                id: toggle
                anchors.centerIn: parent
                hideText: true
                checked: root.p.checked === true
                enabled: root.p.enabled !== false
                scale: Math.min(1, parent.width / Math.max(1, toggle.width), Math.max(parent.height, 24) / Math.max(1, toggle.height))
                onToggled: value => {
                    if (typeof root.p.onChange === "function")
                        root.p.onChange(value);
                }
            }
        }
    }

    Component {
        id: imageComponent

        ClippingRectangle {
            implicitWidth: root.p.width || 64
            implicitHeight: root.p.height || 64
            radius: root.p.radius || 0
            color: "transparent"

            Image {
                anchors.fill: parent
                asynchronous: true
                cache: true
                fillMode: root.p.fit === "cover" ? Image.PreserveAspectCrop : Image.PreserveAspectFit
                sourceSize.width: Math.max(1, parent.width * 2)
                sourceSize.height: Math.max(1, parent.height * 2)
                source: typeof root.p.path === "string" && root.p.path.startsWith("/") ? "file://" + root.p.path.split("/").map(encodeURIComponent).join("/") : ""
            }
        }
    }

    Component {
        id: progressComponent

        Rectangle {
            implicitWidth: root.p.width || 100
            implicitHeight: root.p.height || 6
            radius: root.p.radius || 0
            color: root.resolve(root.p.track || "on_surface_variant/0.22")

            Rectangle {
                width: parent.width * Math.max(0, Math.min(1, root.p.progress || 0))
                height: parent.height
                radius: parent.radius
                color: root.resolve(root.p.fill || "primary")
            }
        }
    }

    Component {
        id: boxComponent

        Rectangle {
            implicitWidth: root.p.width || 0
            implicitHeight: root.p.height || 0
            radius: root.p.radius || 0
            color: root.resolve(root.p.fill)
        }
    }

    Component {
        id: spacerComponent

        Item {
            implicitWidth: root.hasWidth ? root.p.width : 0
            implicitHeight: root.hasHeight ? root.p.height : 0
        }
    }
}