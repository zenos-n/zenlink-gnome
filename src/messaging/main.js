#!/usr/bin/env -S gjs -m
// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Window} from './window.js';
import {objectPath} from './protocol.js';

globalThis._ = text => text;
const app = new Adw.Application({application_id: 'org.zenos.ZenLink.Messages', flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE});
app.add_main_option('device', 0, GLib.OptionFlags.NONE, GLib.OptionArg.STRING, 'Paired phone ID', 'ID');
const windows = new Map();
app.connect('startup', () => {
    Gtk.Window.set_default_icon_name('org.zenos.ZenLink');
    const style = new Gtk.CssProvider();
    style.load_from_file(Gio.File.new_for_uri(import.meta.url).get_parent().get_child('style.css'));
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
});
app.connect('command-line', (application, command) => {
    const deviceId = command.get_options_dict().lookup_value('device', new GLib.VariantType('s'))?.deepUnpack();
    try { objectPath(deviceId); }
    catch { command.printerr_literal('Open Messages from a paired phone in ZenLink, or use --device ID.\n'); return 1; }
    let window = windows.get(deviceId);
    if (!window) {
        window = new Window(app, deviceId);
        windows.set(deviceId, window);
        window.connect('destroy', () => windows.delete(deviceId));
        window.present();
        // The first usable frame precedes service startup and all phone I/O.
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { if (!window._closed) window.connectService(); return GLib.SOURCE_REMOVE; });
    } else window.present();
    return 0;
});
app.run(['zenlink-messages', ...ARGV]);
