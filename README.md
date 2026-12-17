# NectarLink for Dux (DMS)

NectarLink connects your Android phone and PC for cross-device sync and control. This plugin brings that integration to Dux (Dux Modular Shell, formerly DankMaterialShell): read notifications and messages, manage calls, browse photos, share files and clipboard text, and mirror or control your phone. The bar widget shows your phone's connection and battery status and opens the NectarLink panel.

![NectarLink demo](assets/demo.webp)
[Screenshots](SCREENSHOTS.md) of every panel page.

Based on the [NectarLink plugin for Noctalia](https://github.com/vladikchi/nectarlink-plugins) ([last Noctalia version](https://github.com/vladikchi/nectarlink-plugins/tree/9261345/nectarlink)).

## Plugin

| Field | Value |
| --- | --- |
| ID | `nectarLink` |
| Type | `composite`: `daemon` (connection service) + `widget` (bar/dock pill with the panel popout) |
| Version | `1.0.0` |
| Requires | Dux `2.1.0` or later |
| License | [GPL-3.0-or-later](LICENSE) |

## Requirements

- Official `nectarlink-desktop` [`0.1.7`](https://github.com/thtbee/nectarlink/releases/tag/v0.1.7) or later. Older versions only show basic device and activity information.
- `xdg-open` on the shell's `PATH` for the **Linux packages** button.
- For the **Files** picker on API level 2 only: `python3`, system `PyGObject`, `libportal` with its `Xdp-1.0` typelib, and `xdg-desktop-portal` with a FileChooser backend. If the picker is unavailable, the tile offers **Open NectarLink** for manual sharing.
- The official NectarLink Android app paired with Desktop.

Run Desktop and Dux as the same user and use NectarLink's default data directory.

## Installation

1. Clone this repository into the plugins directory (`~/.config/DankMaterialShell/plugins`, the same as `~/.config/dms/plugins`):

   ```sh
   git clone https://github.com/Dimariqe/nectarlink-dux ~/.config/DankMaterialShell/plugins/NectarLink
   ```

2. Open **Settings → Plugins**, click **Scan for Plugins**, and enable **NectarLink**. Or from a terminal: `dms ipc call plugin-scan scan`.
3. Add the **NectarLink** widget to a bar or dock in **Settings → Dank Bar → Widgets**. Click it (left or right button) to open the panel.
4. Start NectarLink Desktop. Under **Settings → Connection**, turn on **Local automation API**. To let the plugin read notifications, messages, call history and photos, turn on **Notifications and messages**.

If **Open application** cannot find NectarLink, set **NectarLink executable** to the absolute path of the AppImage or `nectarlink-desktop` binary.

## What you can do from the panel

- **Home:** select a phone, check its battery, read notifications, and see recent activity. Ring the phone, toggle the flashlight or Do Not Disturb, and manage Wi-Fi, Bluetooth, hotspot, and ringer mode.
- **Screen, camera, and audio:** mirror the screen, take a photo with the phone camera, use it as a webcam, play phone audio on the PC or use the phone as a PC speaker.
- **Typing and sharing:** type on your phone from your PC, send clipboard text in one click, or pick files to send to the selected device.
- **Messages and calls:** read SMS and notification-based chats, send SMS, reply through an active notification, browse call history, dial a number, or manage an active call.
- **Photos, Apps and Deck:** browse albums and request originals, open supported phone apps on the PC, and run Deck tiles configured in NectarLink.

Action buttons send requests directly, without a confirmation dialog. Entering or selecting a number does not dial. Turning off Wi-Fi can disconnect the phone. If an action times out, the plugin does not resend it; check the phone or PC before trying again.

## IPC

```sh
dms ipc call nectarlink toggle            # open or close the panel
dms ipc call nectarlink open
dms ipc call nectarlink close
dms ipc call nectarlink navigate messages # with the panel open
```

`navigate` accepts `home`, `messages`, `calls`, `photos`, `apps`, `deck`, or `guide`. It can load data for the section but never sends a message, places a call, or runs another phone action. `toggle`/`open` need the widget on at least one bar or dock.

## Settings

Open the gear on NectarLink's row in **Settings → Plugins**, or **Plugin settings** in the panel.

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `show_percentage` | `bool` | `true` | Show the battery percentage in the bar widget. |
| `show_charging` | `bool` | `true` | Show a charging icon while the phone is charging. |
| `show_name` | `bool` | `false` | Show the phone name on horizontal bars. |
| `hide_offline` | `bool` | `false` | Hide the widget when no phone is online. |
| `panel_battery` | `bool` | `true` | Show the battery card on Home. |
| `panel_controls` | `bool` | `true` | Show phone switches and session controls on Home. |
| `panel_actions` | `bool` | `true` | Show quick actions and remote typing on Home. |
| `panel_timeline` | `bool` | `true` | Fetch and show recent activity on Home. |
| `panel_notifications` | `bool` | `true` | Fetch and show current notifications on Home. |
| `panel_navigation` | `bool` | `true` | Show the sidebar. |
| `apps_display` | `select` | `icons_text` | `icons` fits more apps per page without labels. |
| `executable` | `string` | `""` | Absolute path to the desktop executable or AppImage. Empty: `nectarlink-desktop` from `PATH`. |

## Layout

- `NectarLinkService.qml` — daemon: polling timer, the host API used by the ported modules (HTTP, translations, toasts, processes, state), IPC.
- `NectarLinkWidget.qml` — bar/dock pill and the panel popout.
- `UiNode.qml` — renders the panel's `ui.*` tree with Dux theme colors and Material Symbols.
- `js/` — connection service, page cache, actions and panel UI, ported from the Noctalia Luau plugin with unchanged behaviour.
- `translations/` — plugin catalogs selected by the Dux locale: English, Russian, German, Spanish, French, Italian, Portuguese, Polish, Ukrainian, Turkish, Japanese, Korean, Simplified and Traditional Chinese (`zh_CN`, `zh_TW`). Missing strings fall back to English.

## Notes

- **Network and privacy:** The plugin reads `~/.local/share/Nectarlink/api-token.json` and sends authenticated HTTP requests only to the desktop app at `127.0.0.1`. If the shell runs with an HTTP proxy, add `127.0.0.1` to `no_proxy`; otherwise the plugin blocks the request rather than sending the token through the proxy.
- **Files and clipboard:** only the current `text` field of `GET /v1/clipboard` is used. Text and selected paths go directly to `POST /v1/send`; they are not saved in shared state, logs, or temporary files.
- **Processes:** the file picker helper (`pick_files.py`) calls the FileChooser portal and prints local paths. It receives no credentials. Launching the app or opening the release page uses argument arrays without a shell.
- **Messages:** chats built from notifications aren't a full message history.
