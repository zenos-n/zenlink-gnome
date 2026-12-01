// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk?version=4.0';
import Graphene from 'gi://Graphene';
import {Window} from '../src/messaging/window.js';
import {fixture, ID} from './fixtures/messaging4.js';
import {objectPath, XML} from '../src/messaging/protocol.js';
globalThis._ = text => text;
const check = (condition, message) => { if (!condition) throw new Error(message); };
const delay = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { resolve(); return GLib.SOURCE_REMOVE; }));
async function wait(condition) {
    const end = GLib.get_monotonic_time() + 5000000;
    while (!condition()) { if (GLib.get_monotonic_time() > end) throw new Error('UI fixture timed out'); await delay(20); }
}
const synthetic = fixture(5000);
// Delay the first service response without blocking the GTK main context.
synthetic.bridge.exported.unexport();
const methods = {};
const serviceReady = GLib.get_monotonic_time() + 1000000;
for (const name of ['GetState', 'GetThread', 'GetContacts', 'ResolveThread', 'Send', 'Refresh']) {
    methods[`${name}Async`] = (args, invocation) => {
        const reply = () => {
            try {
                const result = synthetic.bridge[name](...args);
                invocation.return_value(new GLib.Variant(name === 'Refresh' ? '()' : '(s)', name === 'Refresh' ? [] : [result]));
            } catch (e) { invocation.return_dbus_error('org.zenos.ZenLink.Messaging.Error', e.message); }
            return GLib.SOURCE_REMOVE;
        };
        if (name === 'GetState' && GLib.get_monotonic_time() < serviceReady)
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.ceil((serviceReady - GLib.get_monotonic_time()) / 1000), reply);
        else reply();
    };
}
methods.DownloadAsync = synthetic.bridge.DownloadAsync.bind(synthetic.bridge);
synthetic.bridge.exported = Gio.DBusExportedObject.wrapJSObject(XML, methods);
synthetic.bridge.exported.export(Gio.DBus.session, objectPath(ID));
const app = new Adw.Application({application_id: 'org.zenos.ZenLink.MessagesFixture', flags: Gio.ApplicationFlags.NON_UNIQUE});
let failure;
app.connect('activate', () => {
    const style = new Gtk.CssProvider();
    style.load_from_file(Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('src/messaging/style.css'));
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    if (GLib.getenv('ZENLINK_UI_DARK')) Adw.StyleManager.get_default().color_scheme = Adw.ColorScheme.FORCE_DARK;
    const start = GLib.get_monotonic_time();
    const window = new Window(app, ID);
    let paint = 0;
    window.connect('map', () => {
        const clock = window.get_frame_clock();
        const handler = clock.connect('after-paint', () => { if (!paint) paint = (GLib.get_monotonic_time() - start) / 1000; clock.disconnect(handler); });
    });
    let last = GLib.get_monotonic_time(), maximumGap = 0;
    const heartbeat = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
        const now = GLib.get_monotonic_time(); maximumGap = Math.max(maximumGap, (now - last) / 1000); last = now; return GLib.SOURCE_CONTINUE;
    });
    window.present();
    window.connectService();
    (async () => {
        try {
            await wait(() => paint > 0);
            check(paint < 400, `Cold first frame ${paint}ms`);
            check(window.banner.revealed && !window.sendButton.sensitive, 'Usable pending-service interface');
            window.searchToggle.active = true;
            window.search.text = 'Alice';
            await wait(() => window.state.conversations.length === 5000);
            check(maximumGap < 400, `Large sidebar UI gap ${maximumGap}ms`);
            window.search.text = '';
            await window.openConversation(window.state.conversations.find(c => c.id === '2'));
            await wait(() => window.messageStore.get_n_items() === 1);
            check(window.active.addresses.length === 2 && window.attachButton.sensitive, 'Group MMS composer');
            const io = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_cache_dir(), 'large-message.bin']));
            GLib.mkdir_with_parents(GLib.get_user_cache_dir(), 0o700);
            GLib.file_set_contents(io.get_path(), new Uint8Array(3 * 1024 * 1024).fill(120));
            const slow = {
                query_info_async(attributes, flags, priority, cancellable, callback) {
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => { io.query_info_async(attributes, flags, priority, cancellable, callback); return GLib.SOURCE_REMOVE; });
                }, read_async: (...args) => io.read_async(...args),
            };
            const loading = window.loadFiles([slow]);
            check(window.feedback.label.includes('Preparing'), 'Visible file preparation');
            window.composer.buffer.text = 'Typed while preparing the image';
            await loading;
            check(window._draft().text === 'Typed while preparing the image', 'Slow file preparation preserves new typing');
            check(window._draft().attachments[0].size === 3 * 1024 * 1024, 'Maximum attachment retained');
            check(window.sendButton.sensitive, 'Attachment-only/group sending enabled');
            await window.send();
            check(synthetic.sms.sent.length === 1 && synthetic.sms.sent[0].addresses.length === 2 && synthetic.sms.sent[0].sub_id === 7, 'Actual UI sends group MMS with SIM');
            check(synthetic.sms.sent[0].attachments[0].base64EncodedFile.length === 4 * 1024 * 1024, 'Actual UI retains full attachment bytes');
            synthetic.sms.emit('send-status', synthetic.sms.lastId, 'accepted', 'Accepted');
            await wait(() => window.feedback.label.includes('Carrier delivery'));
            await io.delete_async(GLib.PRIORITY_DEFAULT, null, null);
            const reply = synthetic.bridge.trackReply({id: 'google-reply', title: 'RCS Friend', appName: 'Google Messages', text: 'Hello over RCS', requestReplyId: 'original-remote-input'});
            await window.refresh();
            await window.openConversation(window.state.conversations.find(c => c.id === reply));
            check(!window.attachButton.sensitive && window.titleWidget.subtitle.includes('Google'), 'Phone-app transport is explicit and attachments disabled');
            window.composer.buffer.text = 'Reply via phone app';
            await window.send();
            check(synthetic.replies[0].uuid === 'original-remote-input' && synthetic.sms.sent.length === 1, 'RCS reply never becomes SMS');
            const disconnectStarted = GLib.get_monotonic_time();
            synthetic.device.connected = false;
            await window.refresh();
            await wait(() => !window.sendButton.sensitive && window.banner.revealed);
            check((GLib.get_monotonic_time() - disconnectStarted) / 1000 < 400, 'Disconnected feedback under400ms');
            synthetic.device.connected = true;
            synthetic.bridge.removeReply('google-reply');
            await window.refresh();
            check(!window.composer.sensitive, 'Expired phone-app reply disabled');
            await window.openConversation(window.state.conversations.find(c => c.id === '1'));
            window.composer.buffer.text = 'Draft stays here';
            await window.openConversation(window.state.conversations.find(c => c.id === '2'));
            await window.openConversation(window.state.conversations.find(c => c.id === '1'));
            check(window.composer.buffer.text === 'Draft stays here', 'Draft survives conversation switch');
            check(window.titleWidget.get_mapped() && window.attachButton.get_mapped() && window.sendButton.get_mapped(), 'Conversation controls mapped');
            const foreground = window.feedback.get_style_context().get_color();
            const dark = Adw.StyleManager.get_default().dark;
            check(dark ? foreground.red > .5 : foreground.red < .5, 'Conversation text follows the view background');
            if (GLib.getenv('ZENLINK_UI_WIDTH')) {
                window.set_default_size(Number(GLib.getenv('ZENLINK_UI_WIDTH')), 680);
                await delay(250);
                check(window.split.collapsed, 'Narrow window collapses sidebar');
                check(window.sendButton.get_mapped() && window.composer.get_width() > 60, 'Narrow composer remains usable');
            }
            // Real SMS bodies may end with blank lines; trim the display, never cached data.
            const padded = 'First line\nSecond line\n\nAnother paragraph\n\n';
            synthetic.sms.threads['1'][0].body = padded;
            await window.refresh();
            await delay(100);
            const find = (widget, css) => {
                if (widget.has_css_class(css)) return widget;
                for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
                    const match = find(child, css); if (match) return match;
                }
                return null;
            };
            const text = find(window.messageList, 'message-text');
            const bubble = find(window.messageList, 'message-bubble');
            const meta = find(window.messageList, 'message-meta');
            check(!find(window.chatList, 'chat-preview').get_text().includes('\n'), 'Conversation previews stay on one line');
            check(text.get_text() === padded.trimEnd() && synthetic.sms.threads['1'][0].body === padded, 'Display trims trailing blank lines without changing message data');
            const [placed, bubbleBounds] = bubble.compute_bounds(window.messageScroll);
            check(placed && bubbleBounds.get_y() + bubbleBounds.get_height() >= window.messageScroll.get_height() - 32, 'Short conversation anchors to the bottom above the composer');
            check(bubble.get_height() <= text.get_height() + meta.get_height() + 32, 'Bubble has compact padding without vertical stretching');
            window.composer.buffer.text = '';
            await delay(100);
            check(window.composerBox.get_height() <= 44 && !window.feedback.visible, 'Empty Monogram composer remains compact without a permanent footer');
            check(window.sendButton.get_parent() !== window.composerBox && window.sendButton.child.file.endsWith('paper-plane-symbolic.svg'), 'Original Monogram plane sits outside the input');
            window.composer.buffer.text = Array(30).fill('Wrapped line').join('\n');
            await delay(100);
            check(window.inputScroll.get_height() <= 108 && window.inputScroll.vscrollbar_policy === Gtk.PolicyType.AUTOMATIC, 'Multiline composer caps at Monogram height');
            window.composer.buffer.text = '';
            await delay(100);
            check(window.composerBox.get_height() <= 44, 'Composer shrinks back after a multiline draft');
            if (GLib.getenv('ZENLINK_UI_SCREENSHOT')) {
                await delay(150);
                const paintable = new Gtk.WidgetPaintable({widget: window});
                const snapshot = new Gtk.Snapshot();
                paintable.snapshot(snapshot, window.get_width(), window.get_height());
                const node = snapshot.to_node();
                const bounds = new Graphene.Rect(); bounds.init(0, 0, window.get_width(), window.get_height());
                window.get_renderer().render_texture(node, bounds).save_to_png(GLib.getenv('ZENLINK_UI_SCREENSHOT'));

            }
            const original = synthetic.sms.threads['1'][0];
            synthetic.sms.threads['1'] = Array.from({length: 120}, (_, i) => ({...original,
                _id: 10000 + i, date: Date.now() - (120 - i) * 1000, body: `History message ${i}`}));
            await window.openConversation(window.state.conversations.find(c => c.id === '1'));
            await delay(100);
            const adjustment = window.messageScroll.vadjustment;
            const atBottom = () => adjustment.value + adjustment.page_size >= adjustment.upper - 32;
            check(atBottom() && window.messages[0]._id === 10070 && window.messages.at(-1)._id === 10119, 'Long conversation opens at newest messages in chronological order');
            adjustment.value = 0;
            synthetic.sms.threads['1'].push({...original, _id: 10120, date: Date.now(), body: 'New message while reading history'});
            await window.refresh();
            await delay(100);
            check(!atBottom(), 'Incoming message does not pull the reader away from older history');
            adjustment.value = adjustment.upper - adjustment.page_size;
            synthetic.sms.threads['1'].push({...original, _id: 10121, date: Date.now() + 1, body: 'New message at the bottom'});
            await window.refresh();
            await delay(100);
            check(atBottom() && window.messages.at(-1)._id === 10121, 'Incoming message stays anchored when already at the bottom');
            await window.applyOpening({serial: 10, addresses: [{address: '+48111111111'}], body: 'URI prefilled draft'});
            check(window.composer.buffer.text === 'URI prefilled draft', 'SMS URI prefill survives async thread resolution');
            await window.applyOpening({serial: 11, thread: '2'});
            check(window.composer.buffer.text !== 'URI prefilled draft', 'Later opening never reuses a stale shared body');
            synthetic.device.paired = false;
            await window.refresh();
            check(window.messageStore.get_n_items() === 0 && window.chatStore.get_n_items() === 0, 'Unpair clears private data');
            check(maximumGap < 400, `Maximum UI gap ${maximumGap}ms`);
            print(`GTK4 messaging UI PASS: first paint ${paint.toFixed(1)}ms, largest UI gap ${maximumGap.toFixed(1)}ms, 5000 conversations, 3MiB slow attachment, groups, SIM, RCS, drafts and unpair`);
        } catch (e) { failure = e; printerr(e.stack); }
        finally {
            GLib.source_remove(heartbeat);
            window.close();
            synthetic.destroy();
            app.quit();
        }
    })();
});
app.run([]);
if (failure) throw failure;
