# ZenLink desktop extension

## SMS, MMS and RCS replies

Messaging supports SMS, MMS attachments (including attachment-only messages),
group MMS replies and the conversation's SIM selection. Use the paperclip in the
composer to attach files; incoming attachments have previews where available and
a Save action. Outgoing files are limited to 10 parts and 3 MiB total; carriers
may impose smaller limits or charge for MMS. Phone acceptance is shown separately
from carrier delivery, which is not confirmed by this interface.

RCS text replies use OnePlus Messages or Google Messages' live notification
reply action. Enable ZenLink notification access and notification sharing for
the messaging app. The phone app selects its transport and retains its own SMS
fallback settings. ZenLink does not silently substitute its SMS sender for a
notification reply. This does not provide RCS history, new RCS conversations,
RCS file sending, read receipts or typing indicators. Stock Android restricts
the RCS single-registration APIs to privileged, carrier-certified apps:
https://source.android.com/docs/core/connect/ims-single-registration

Both the Android and desktop builds are needed for validation/status reporting.
No change of default messaging app or root access is required.

Fork of https://github.com/GSConnect/gnome-shell-extension-gsconnect, based on
upstream tag `v72`. Full upstream Git history has been fetched. The imported
snapshot is preserved on branch `snapshot-import`; development is on `zenlink`.
Hosted at https://github.com/zenos-n/zenlink-gnome.
Original licenses and attribution are retained.

Identity: `zenlink@zenos-n.github.io`, application/D-Bus ID `org.zenos.ZenLink`,
and separate `zenlink` configuration/cache/runtime directories.

The media plugin receives its configuration from the paired Android app. Its
local action shows status/preview and Stop. Phone mic audio goes to a dedicated
virtual input; PC playback uses a separate output and monitor. Internal audio
streams cannot fall back or be restored to unrelated devices. Phone video can
feed `/dev/video10`, provided the host has v4l2loopback. The Nix host module sets
up the module, permissions, dependencies, and firewall rules.

Build with `nix build` and check with `nix flake check`. `nix/host.nix` exports the
reusable host integration through the flake's `nixosModules.default`.

PC-only runtime check, from the workspace desktop development shell:

```sh
gjs -m installed-tests/test-media-runtime.js /path/to/installed/extension installed-tests/test-audio-routing.py
```

This uses isolated audio nodes and silence, without a phone connection. The
separate `test-audio-routing.py` checks an already active default streaming session
without recording media. `test-media.js` verifies protocol validation and defaults.

Initial video is JPEG at up to 320 pixels on the long edge / 5 fps, and audio is
48 kHz mono PCM. See the workspace README for device-test limitations.


## VR and desktop workspace

ZenLink now includes the native C++ Quest desktop/PCVR backend and GNOME bridge.
Open **VR & Desktop** in ZenLink's quick-settings menu or preferences. The
libadwaita window selects WiVRn/SteamVR, startup applications and immersive
window overlays. OVR Advanced Settings is available as a SteamVR startup preset.

The native backend is socket-activated and exits without a receiver; unused
workspace streaming adds no resident encoder, host process or VR runtime.
The existing Quest receiver and private pairing files remain compatible.
On the first integrated login, ZenLink disables the prototype service and backs
up/removes the separate Quest Workspace extension and launcher. A fresh GNOME
login is required to load changed extension code. Pairing data is preserved.

Source and PC-only validation details are in workspace/README.md. Native code
is MIT licensed; ZenLink shell/service integration retains its respective
SPDX notices. HDR panoramas are CC0 with attribution alongside the assets.

### GNOME 51 D-Bus compatibility

The service uses GSConnect's `DBus.wrapObject` implementation from upstream
commit `61cc76b966f95a19d396fe0fc42a755fcb902bd4` (GNOME 51 work in
https://github.com/GSConnect/gnome-shell-extension-gsconnect/pull/2192).
Its original GSConnect attribution and GPL-2.0-or-later license are retained.
The standalone wl-clipboard portal uses composition for the same final-type
restriction in GJS 1.90. Never subclass `GjsPrivate.DBusImplementation`.
