<!--
SPDX-FileCopyrightText: GSConnect Developers https://github.com/GSConnect

SPDX-License-Identifier: GPL-2.0-or-later
-->

# ZenLink

[<img src="https://raw.githubusercontent.com/andyholmes/gnome-shell-extensions-badge/master/get-it-on-ego.svg?sanitize=true" alt="Get it on GNOME Extensions" height="100" align="middle">][ego] [<img alt="Available in the Chrome Web Store" src="https://raw.githubusercontent.com/ZenLink/gnome-shell-extension-gsconnect/main/data/images/chrome-badge.png" align="middle" hspace="12"/>][chrome] [<img src="https://raw.githubusercontent.com/ZenLink/gnome-shell-extension-gsconnect/main/data/images/firefox-badge.png" alt="Get the Add-On" align="middle">][firefox]

## Overview

[ZenLink][ego] is a complete implementation of [KDE Connect][kdeconnect]
especially for GNOME Shell with Nautilus, [Chrome][chrome] and
[Firefox][firefox] integration. The KDE Connect team has applications for Linux,
BSD, Android, Sailfish, iOS, macOS and Windows.

With ZenLink you can securely connect to mobile devices and other desktops to:

* Share files, links and text
* Send and receive messages
* Sync clipboard content
* Sync contacts
* Sync notifications
* Control media players
* Control system volume
* Execute predefined commands
* And more…

Please see the **[Wiki][wiki]** for more information about
**[Features][features]** and **[Help][help]**.

## Desktop messaging

Messages and notification replies open a compact GTK4/libadwaita window inspired
by [Monogram Desktop](https://github.com/doromiert/monogram-desktop). It includes
search, unread filtering, contact selection, group SMS/MMS, attachment previews
and saving, drafts, and a multiline composer. The layout collapses to one pane
in narrow windows. Stories, stickers and Monero are omitted.

The paired-device service keeps handling transport and permissions. Phone-app
replies preserve the original notification action (including Google and OnePlus
Messages RCS replies); they provide live text replies, not RCS history or new
RCS conversations. Send status reports phone acceptance, not carrier delivery.
Attachments retain the existing 10-file/3-MiB send bound and carrier limits.

`nix build` includes the extension and the separate GTK4 frontend; `nix build
.#messages` builds only the frontend. `nix build
.#checks.x86_64-linux.messaging-ui` runs isolated IPC and native UI checks with
synthetic phones, 5,000 threads, slow attachment I/O, and narrow/dark/HiDPI views.
Open Messages using the paired phone's action; `zenlink-messages --device ID`
also opens that phone's window. [Attribution and license](src/messaging/NOTICE.md).

## Project Status

ZenLink is now under the GitHub organisation [ZenLink][gsconnect-org].

Please note, this project has migrated from a developer-driven model to a
community-driven model. This means that ZenLink does not have dedicated
developers working on new features or bug fixes. Instead, the project relies on
contributions from its users and distributions that choose to package it.

If you would like to take a more active role in the development and maintenance
of ZenLink, you can start by [triaging new issues][issues],
[fixing confirmed issues][help-wanted] and [reviewing contributions][needs-review].
If you need additional permissions, you may request them from one of the
[current maintainers][people].

## Nightly Builds

For early updaters of GNOME Shell and those that wish to test the upcoming version
of ZenLink, there are automated builds available for [download][nightly-build].
See [Installing from Nightly Build][nightly-install] for installation instructions.

[ego]: https://extensions.gnome.org/extension/1319/gsconnect/
[chrome]: https://chrome.google.com/webstore/detail/gsconnect/jfnifeihccihocjbfcfhicmmgpjicaec
[firefox]: https://addons.mozilla.org/firefox/addon/gsconnect/
[kdeconnect]: https://userbase.kde.org/KDEConnect
[wiki]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/
[features]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/Features
[help]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/Help

[gsconnect-org]: https://github.com/GSConnect
[issues]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/issues
[help-wanted]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22
[needs-review]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/pulls?q=is%3Apr+is%3Aopen+label%3A%22needs+review%22
[people]: https://github.com/orgs/ZenLink/people
[nightly-build]: https://nightly.link/ZenLink/gnome-shell-extension-gsconnect/workflows/main/main/zenlink@zenos-n.github.io.zip
[nightly-install]: https://github.com/GSConnect/gnome-shell-extension-gsconnect/wiki/Installation#install-from-nightly-build
