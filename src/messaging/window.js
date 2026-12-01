// SPDX-License-Identifier: GPL-3.0-or-later
// Compact chat presentation adapted from Monogram Desktop; see NOTICE.md.
import Adw from 'gi://Adw?version=1';
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import * as Files from '../service/utils/messaging.js';
import * as URI from '../service/utils/uri.js';
import {BUS_NAME, INTERFACE, objectPath, recipients, messageKey} from './protocol.js';

const Item = GObject.registerClass(class ZenLinkMessageItem extends GObject.Object {
    _init(record) { super._init(); this.record = record; }
});
const box = (vertical = false, spacing = 0) => new Gtk.Box({orientation: vertical ? Gtk.Orientation.VERTICAL : Gtk.Orientation.HORIZONTAL, spacing});
function label(text, css = '') {
    return new Gtk.Label({label: String(text || ''), xalign: 0, css_classes: css.split(' ').filter(Boolean)});
}
function button(icon, title) {
    const widget = new Gtk.Button({icon_name: icon, tooltip_text: title, valign: Gtk.Align.CENTER, css_classes: ['flat']});
    widget.update_property([Gtk.AccessibleProperty.LABEL], [title]);
    return widget;
}
function clear(widget) { while (widget.get_first_child()) widget.remove(widget.get_first_child()); }
const time = date => Number.isFinite(Number(date)) ? new Intl.DateTimeFormat(undefined, {hour: 'numeric', minute: '2-digit'}).format(new Date(Number(date))) : '';

export const Window = GObject.registerClass(class ZenLinkMessagesWindow extends Adw.ApplicationWindow {
    _init(app, deviceId) {
        super._init({application: app, title: 'ZenLink · Messages', default_width: 960, default_height: 680,
            width_request: 360, height_request: 420, css_classes: ['zenlink-messages']});
        this.deviceId = deviceId;
        this.cancel = new Gio.Cancellable();
        this.state = {connected: false, paired: false, conversations: []};
        this.drafts = new Map();
        this.pending = new Map();
        this.earlyStatuses = new Map();
        this._serial = 0;
        this._selectionGeneration = 0;
        this._threadsRevision = 0;
        this._loadingFiles = false;
        this._listFactories = [];
        this._imageLoads = new Map();
        this._closed = false;
        const schema = Gio.SettingsSchemaSource.get_default().lookup('org.zenos.ZenLink.Messaging', true);
        if (schema) {
            this.settings = new Gio.Settings({settings_schema: schema, path: `/org/zenos/zenlink/messages/d${deviceId}/`});
            for (const [id, text] of Object.entries(this.settings.get_value('drafts').deepUnpack())) this.drafts.set(id, {text, attachments: []});
            const [width, height] = this.settings.get_value('window-size').deepUnpack();
            this.set_default_size(Math.max(360, width), Math.max(420, height));
            if (this.settings.get_boolean('window-maximized')) this.maximize();
        }
        this._build();
        this.connect('close-request', () => {
            this._saveDraft();
            if (this.settings) {
                const width = this.default_width, height = this.default_height;
                this.settings.set_value('window-size', new GLib.Variant('(ii)', [width, height]));
                this.settings.set_boolean('window-maximized', this.maximized);
                this._persistDrafts();
            }
            this._closed = true;
            // Release list rows while JS callbacks are still valid, before GObject GC.
            for (const list of [this.chatList, this.messageList]) { list.model = null; list.factory = null; }
            for (const [factory, bind] of this._listFactories) factory.disconnect(bind);
            for (const cancellable of this._imageLoads.keys()) cancellable.cancel();
            this._imageLoads.clear();
            this._listFactories = [];
            if (this._bottomTick) this.messageList.remove_tick_callback(this._bottomTick);
            this._bottomTick = 0;
            this.cancel.cancel();
            if (this.proxy && this._signalId) this.proxy.disconnect(this._signalId);
            for (const source of [this._refreshSource, this._draftSource, this._composerHeightSource]) if (source) GLib.source_remove(source);
            for (const pending of this.pending.values()) if (pending.timeout) GLib.source_remove(pending.timeout);
            return false;
        });
    }

    _build() {
        this.toast = new Adw.ToastOverlay();
        this.split = new Adw.NavigationSplitView({min_sidebar_width: 250, max_sidebar_width: 320, sidebar_width_fraction: 0.32});
        this.toast.child = this.split;
        this.content = this.toast;
        const breakpoint = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 700sp')});
        breakpoint.add_setter(this.split, 'collapsed', true);
        this.add_breakpoint(breakpoint);

        const sidebar = new Adw.ToolbarView({css_classes: ['chat-sidebar']});
        const header = new Adw.HeaderBar();
        header.title_widget = new Adw.WindowTitle({title: 'Messages'});
        const compose = button('list-add-symbolic', 'New Message');
        compose.connect('clicked', () => this.newMessage());
        header.pack_end(compose);
        this.searchToggle = new Gtk.ToggleButton({icon_name: 'system-search-symbolic', tooltip_text: 'Search conversations'});
        header.pack_start(this.searchToggle);
        const refresh = button('view-refresh-symbolic', 'Refresh Messages');
        refresh.connect('clicked', async () => {
            this.status('Refreshing phone messages…');
            try { await this.call('Refresh'); await this.refresh(); } catch (e) { this.error(e); }
        });
        header.pack_end(refresh);
        sidebar.add_top_bar(header);
        const sideContent = box(true, 6);
        this.search = new Gtk.SearchEntry({placeholder_text: 'Search conversations', search_delay: 100});
        const searchBar = new Gtk.SearchBar({child: this.search, show_close_button: false});
        searchBar.connect_entry(this.search);
        this.searchToggle.bind_property('active', searchBar, 'search-mode-enabled', GObject.BindingFlags.BIDIRECTIONAL);
        sideContent.append(searchBar);
        const filters = new Adw.ToggleGroup({margin_start: 12, margin_end: 12});
        filters.add(new Adw.Toggle({name: 'all', label: 'All'}));
        filters.add(new Adw.Toggle({name: 'unread', label: 'Unread'}));
        filters.active_name = 'all';
        this.unreadOnly = false;
        filters.connect('notify::active-name', () => { this.unreadOnly = filters.active_name === 'unread'; this.chatFilter.changed(Gtk.FilterChange.DIFFERENT); });
        sideContent.append(filters);
        this.chatStore = new Gio.ListStore({item_type: Item});
        this.chatFilter = Gtk.CustomFilter.new(item => {
            const record = item.record;
            const match = `${record.title} ${record.preview}`.toLocaleLowerCase().includes(this.search.text.toLocaleLowerCase());
            return match && (!this.unreadOnly || record.unread);
        });
        this.filtered = new Gtk.FilterListModel({model: this.chatStore, filter: this.chatFilter});
        this.chatSelection = new Gtk.SingleSelection({model: this.filtered, autoselect: false, can_unselect: true});
        const chatFactory = new Gtk.SignalListItemFactory();
        const chatBind = chatFactory.connect('bind', (factory, item) => item.set_child(this._chatRow(item.item.record)));
        this._listFactories.push([chatFactory, chatBind]);
        this.chatList = new Gtk.ListView({model: this.chatSelection, factory: chatFactory, single_click_activate: true, css_classes: ['chat-list'], vexpand: true});
        this.chatList.connect('activate', (list, position) => this.openConversation(this.filtered.get_item(position).record));
        this.search.connect('search-changed', () => this.chatFilter.changed(Gtk.FilterChange.DIFFERENT));
        const chatScroll = new Gtk.ScrolledWindow({child: this.chatList, hscrollbar_policy: Gtk.PolicyType.NEVER, vexpand: true});
        sideContent.append(chatScroll);
        this.sidebarStatus = label('Connecting to phone…', 'dim-label sidebar-status');
        this.sidebarStatus.wrap = true;
        sideContent.append(this.sidebarStatus);
        sidebar.content = sideContent;
        this.split.sidebar = new Adw.NavigationPage({title: 'Messages', child: sidebar});

        const conversation = new Adw.ToolbarView({css_classes: ['conversation-view']});
        this.conversationHeader = new Adw.HeaderBar();
        this.titleWidget = new Adw.WindowTitle({title: 'ZenLink', subtitle: 'Choose a conversation'});
        this.conversationHeader.title_widget = this.titleWidget;
        conversation.add_top_bar(this.conversationHeader);
        this.banner = new Adw.Banner({title: 'Connecting to the phone service…', revealed: true});
        conversation.add_top_bar(this.banner);
        this.pages = new Gtk.Stack({hexpand: true, vexpand: true});
        this.empty = new Adw.StatusPage({icon_name: 'mail-unread-symbolic', title: 'Your Phone’s Messages',
            description: 'Choose a conversation or start a new SMS or MMS.'});
        this.pages.add_named(this.empty, 'empty');
        const messagePane = box(true);
        this.older = new Gtk.Button({label: 'Load Earlier Messages', halign: Gtk.Align.CENTER, margin_top: 6, margin_bottom: 6, visible: false});
        this.older.connect('clicked', () => this.loadMessages(true));
        messagePane.append(this.older);
        this.messageStore = new Gio.ListStore({item_type: Item});
        const messageFactory = new Gtk.SignalListItemFactory();
        const messageBind = messageFactory.connect('bind', (factory, item) => {
            item._cancel?.cancel();
            item._cancel = new Gio.Cancellable();
            item.set_child(this._messageRow(item.item.record, item._cancel));
        });
        this._listFactories.push([messageFactory, messageBind]);
        this.messageList = new Gtk.ListView({model: new Gtk.NoSelection({model: this.messageStore}), factory: messageFactory,
            css_classes: ['messages'], single_click_activate: false, valign: Gtk.Align.END});
        this.messageScroll = new Gtk.ScrolledWindow({child: this.messageList, hscrollbar_policy: Gtk.PolicyType.NEVER, vexpand: true});
        const reading = new Gtk.EventControllerScroll({flags: Gtk.EventControllerScrollFlags.VERTICAL});
        reading.connect('scroll', (controller, dx, dy) => {
            if (dy < 0 && this._bottomTick) { this.messageList.remove_tick_callback(this._bottomTick); this._bottomTick = 0; }
            return false;
        });
        this.messageScroll.add_controller(reading);
        messagePane.append(this.messageScroll);
        this.pages.add_named(messagePane, 'messages');
        const conversationContent = box(true);
        conversationContent.append(this.pages);
        conversation.content = conversationContent;

        const composerShell = box(true);
        composerShell.add_css_class('composer-shell');
        const line = box(false, 8);
        const composerBox = box(true, 2);
        composerBox.hexpand = true;
        composerBox.valign = Gtk.Align.CENTER;
        composerBox.add_css_class('composer');
        this.composerBox = composerBox;
        this.chips = box(false, 6);
        this.chips.visible = false;
        const attachments = new Gtk.ScrolledWindow({child: this.chips, hscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
            vscrollbar_policy: Gtk.PolicyType.NEVER, propagate_natural_height: true});
        attachments.add_css_class('attachment-preview-strip');
        this.chips.bind_property('visible', attachments, 'visible', GObject.BindingFlags.SYNC_CREATE);
        composerBox.append(attachments);
        const composerRow = box(false, 2);
        this.attachButton = button('mail-attachment-symbolic', 'Attach Files');
        this.attachButton.connect('clicked', () => this.chooseFiles());
        composerRow.append(this.attachButton);
        this.composer = new Gtk.TextView({wrap_mode: Gtk.WrapMode.WORD_CHAR, accepts_tab: false, top_margin: 6, bottom_margin: 6,
            left_margin: 4, right_margin: 4, hexpand: true});
        this.composer.update_property([Gtk.AccessibleProperty.LABEL], ['Message']);
        this.inputScroll = new Gtk.ScrolledWindow({child: this.composer, propagate_natural_height: false, max_content_height: 108,
            min_content_height: 32, hexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.AUTOMATIC});
        this.inputScroll.vadjustment.connect('changed', () => this._queueComposerHeight());
        const input = new Gtk.Overlay({child: this.inputScroll, hexpand: true});
        this.placeholder = new Gtk.Label({label: 'Message…', xalign: 0, halign: Gtk.Align.FILL, valign: Gtk.Align.CENTER,
            margin_start: 4, can_target: false, css_classes: ['dim-label']});
        input.add_overlay(this.placeholder);
        composerRow.append(input);
        const emoji = new Gtk.EmojiChooser();
        const emojiButton = new Gtk.MenuButton({icon_name: 'face-smile-symbolic', tooltip_text: 'Emoji', popover: emoji,
            valign: Gtk.Align.CENTER, css_classes: ['flat']});
        emoji.connect('emoji-picked', (chooser, text) => this.composer.buffer.insert_at_cursor(text, -1));
        composerRow.append(emojiButton);
        composerBox.append(composerRow);
        line.append(composerBox);
        this.sendButton = button('mail-send-symbolic', 'Send Message');
        this.sendButton.remove_css_class('flat');
        this.sendButton.add_css_class('suggested-action');
        this.sendButton.add_css_class('send');
        const plane = new Gtk.Image({file: Gio.File.new_for_uri(import.meta.url).get_parent().get_child('paper-plane-symbolic.svg').get_path(), pixel_size: 20});
        this.sendButton.child = plane;
        this.sendButton.connect('clicked', () => this.send());
        line.append(this.sendButton);
        composerShell.append(line);
        this.feedback = label('', 'dim-label composer-status');
        this.feedback.wrap = true;
        this.feedback.visible = false;
        composerShell.append(this.feedback);
        // Monogram keeps the editor out of ToolbarView's draggable WindowHandle.
        conversationContent.append(composerShell);
        this.split.content = new Adw.NavigationPage({title: 'Conversation', child: conversation});
        this.composer.buffer.connect('changed', () => { this._updateComposer(); this._queueComposerHeight(); this._saveDraft(); });
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (controller, key, keycode, state) => {
            if ((key === Gdk.KEY_Return || key === Gdk.KEY_KP_Enter) && !(state & Gdk.ModifierType.SHIFT_MASK)) { this.send(); return true; }
            return false;
        });
        this.composer.add_controller(keys);
        const shortcuts = new Gtk.EventControllerKey();
        shortcuts.connect('key-pressed', (controller, key, code, state) => {
            if (state & Gdk.ModifierType.CONTROL_MASK) {
                if (key === Gdk.KEY_f) { this.searchToggle.active = true; this.search.grab_focus(); return true; }
                if (key === Gdk.KEY_n) { this.newMessage(); return true; }
            }
            return false;
        });
        this.add_controller(shortcuts);
        this._updateComposer();
    }

    async connectService() {
        try {
            this.proxy = await new Promise((resolve, reject) => Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION,
                Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES, null, BUS_NAME, objectPath(this.deviceId), INTERFACE,
                this.cancel, (source, result) => {
                    try { resolve(Gio.DBusProxy.new_for_bus_finish(result)); } catch (e) { reject(e); }
                }));
            this._signalId = this.proxy.connect('g-signal', (proxy, sender, name, parameters) => {
                const values = parameters.deepUnpack();
                if (name === 'Changed') this.scheduleRefresh();
                else if (name === 'Open') this.applyOpening(JSON.parse(values[0]));
                else if (name === 'SendStatus') this.sendStatus(...values);
            });
            this.proxy.connect('notify::g-name-owner', () => {
                if (this.proxy.g_name_owner) this.scheduleRefresh();
                else { this.state.connected = false; this.banner.title = 'Phone service stopped. Your draft is kept.'; this.banner.revealed = true; this._updateComposer(); }
            });
            await this.refresh();
        } catch (e) { this.error(e); }
    }

    async call(method, signature = '()', values = []) {
        if (!this.proxy) throw new Error('Connecting to the phone service…');
        const result = await new Promise((resolve, reject) => this.proxy.call(method, new GLib.Variant(signature, values),
            Gio.DBusCallFlags.NONE, method === 'Download' ? 35000 : 15000, this.cancel, (proxy, reply) => {
                try { resolve(proxy.call_finish(reply)); } catch (e) { reject(e); }
            }));
        return result.deepUnpack()[0];
    }

    scheduleRefresh() {
        if (this._refreshSource || this._closed) return;
        this._refreshSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
            this._refreshSource = 0;
            this.refresh().catch(e => this.error(e));
            return GLib.SOURCE_REMOVE;
        });
    }

    async refresh() {
        const revision = ++this._threadsRevision;
        const state = JSON.parse(await this.call('GetState'));
        if (this._closed || revision !== this._threadsRevision) return;
        this.state = state;
        this._updateComposer();
        this.sidebarStatus.label = state.name || 'Phone';
        this.banner.title = !state.paired ? 'Pair this phone to read messages.' : !state.connected ? 'Phone disconnected. Cached messages are available.' : '';
        this.banner.revealed = !state.connected || !state.paired;
        this._rebuildingChats = true;
        this.chatStore.splice(0, this.chatStore.get_n_items(), state.conversations.map(record => new Item(record)));
        this._rebuildingChats = false;
        if (!state.paired) {
            this.active = null;
            this.messageStore.remove_all();
            this.pages.visible_child_name = 'empty';
        } else if (this.active) {
            const record = state.conversations.find(c => c.id === this.active.id);
            if (record) { this.active = record; this._setTitle(); await this.loadMessages(false, true); }
            else if (this.active.kind === 'phone') this.status('This phone-app reply is no longer available. Wait for a new notification.');
            else if (this.active.kind === 'new') {
                const id = await this.call('ResolveThread', '(s)', [JSON.stringify(this.active.addresses)]);
                const existing = state.conversations.find(c => c.id === id);
                if (existing) { this._saveDraft(); this.drafts.set(id, this._draft()); this.openConversation(existing); }
            }
        }
        await this.applyOpening(state.opening);
        this._updateComposer();
        if (!this.active && state.conversations.length === 0) {
            this.empty.description = state.connected ? 'Start an SMS or MMS, or reply when a phone-app notification arrives.' : 'Connect your phone to load conversations.';
        }
    }

    _chatRow(record) {
        const row = box(false, 12);
        row.add_css_class('chat-row');
        row.update_property([Gtk.AccessibleProperty.LABEL], [`${record.title}, ${record.preview}`]);
        row.append(new Adw.Avatar({size: 44, text: record.title, show_initials: true}));
        const titles = box(true, 4);
        titles.hexpand = true;
        const name = label(record.title, 'chat-name');
        name.ellipsize = Pango.EllipsizeMode.END;
        name.single_line_mode = true;
        const preview = label(`${record.kind === 'phone' ? `${record.appName} · ` : ''}${String(record.preview || 'Attachment').replace(/\s+/g, ' ').trim()}`, 'chat-preview');
        preview.ellipsize = Pango.EllipsizeMode.END;
        preview.single_line_mode = true;
        titles.append(name); titles.append(preview); row.append(titles);
        const end = box(true, 6);
        end.append(label(time(record.date), 'chat-time'));
        if (record.unread) end.append(new Gtk.Image({icon_name: 'media-record-symbolic', pixel_size: 10, css_classes: ['accent']}));
        row.append(end);
        return row;
    }

    _draft() { return this.active ? this.drafts.get(this.active.id) || {text: '', attachments: []} : {text: '', attachments: []}; }
    _saveDraft() {
        if (!this.active || this._settingDraft) return;
        this.drafts.set(this.active.id, {text: this.composer.buffer.text, attachments: this._draft().attachments});
        if (!this._draftSource) this._draftSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 750, () => {
            this._draftSource = 0; this._persistDrafts(); return GLib.SOURCE_REMOVE;
        });
    }
    _persistDrafts() {
        if (!this.settings) return;
        const values = {};
        for (const [id, draft] of [...this.drafts].slice(-256)) if (draft.text) values[id] = draft.text.slice(0, 16384);
        this.settings.set_value('drafts', new GLib.Variant('a{ss}', values));
    }

    async applyOpening(opening) {
        if (!opening || opening.serial <= this._serial) return;
        this._serial = opening.serial;
        if (opening.thread) {
            const record = this.state.conversations.find(c => c.id === opening.thread);
            if (record) await this.openConversation(record, opening.body);
        } else if (opening.addresses?.length) await this.composeTo(opening.addresses, opening.body, opening.serial);
        else if (opening.body !== undefined) {
            if (this.active) this.composer.buffer.text = opening.body;
            else this.sharedBody = opening.body;
        }
    }

    _setTitle() {
        this.titleWidget.title = this.active.title;
        this.titleWidget.subtitle = this.active.kind === 'phone' ? `Reply through ${this.active.appName}` : 'SMS / MMS';
    }

    async openConversation(record, body = undefined) {
        this._saveDraft();
        this.active = record;
        this._selectionGeneration++;
        this.messages = [];
        this.offset = 0;
        this.messageSignature = '';
        this.messageStore.remove_all();
        this._setTitle();
        for (let i = 0; i < this.filtered.get_n_items(); i++) {
            if (this.filtered.get_item(i).record.id === record.id) { this.chatSelection.selected = i; break; }
        }
        this.pages.visible_child_name = 'messages';
        this.split.show_content = true;
        this._settingDraft = true;
        this.composer.buffer.text = body ?? this.sharedBody ?? this._draft().text;
        this.sharedBody = undefined;
        this._settingDraft = false;
        this._showAttachments();
        this._updateComposer();
        this.composer.grab_focus();
        if (record.kind !== 'new') {
            this.status('Loading messages…');
            await this.loadMessages();
        } else {
            this.status('');
            this._renderMessages();
        }
    }

    async loadMessages(older = false, refreshing = false) {
        if (!this.active || this.active.kind === 'new') return;
        const generation = this._selectionGeneration;
        const id = this.active.id;
        const offset = older ? this.offset : 0;
        try {
            const result = JSON.parse(await this.call('GetThread', '(suu)', [id, offset, refreshing ? Math.min(100, Math.max(50, this.messages.length)) : 50]));
            if (generation !== this._selectionGeneration || this._closed) return;
            const combined = older ? [...result.messages, ...this.messages] : refreshing ? [...this.messages, ...result.messages] : result.messages;
            this.messages = [...new Map(combined.map(message => [messageKey(message), message])).values()].sort((a, b) => a.date - b.date);
            this.offset = older ? result.offset : this.messages.length;
            this.older.visible = this.offset < result.total;
            this._reconcilePending();
            this._renderMessages(!older && !refreshing);
            if (!refreshing) this.status('');
        } catch (e) { this.error(e); }
    }

    _reconcilePending() {
        const used = new Set();
        for (const [id, pending] of this.pending) {
            if (pending.thread !== this.active.id || pending.status !== 'Handed to phone') continue;
            const sent = this.messages.find(m => m.type === 2 && !used.has(messageKey(m)) && m.body === pending.body && m.date >= pending.date - 5000 &&
                (m.attachments?.length || 0) === pending.attachments.length);
            if (sent) { used.add(messageKey(sent)); if (pending.timeout) GLib.source_remove(pending.timeout); this.pending.delete(id); }
        }
    }

    _renderMessages(scroll = false) {
        const pending = [...this.pending.values()].filter(p => p.thread === this.active?.id);
        const records = [...this.messages, ...pending];
        const signature = JSON.stringify(records, (key, value) => key === 'base64EncodedFile' ? undefined : value);
        if (signature === this.messageSignature) return;
        this.messageSignature = signature;
        const adjustment = this.messageScroll.vadjustment;
        const atBottom = adjustment.value + adjustment.page_size >= adjustment.upper - 64;
        this.messageStore.splice(0, this.messageStore.get_n_items(), records.map(record => new Item(record)));
        if (this._bottomTick) this.messageList.remove_tick_callback(this._bottomTick);
        this._bottomTick = 0;
        if ((scroll || atBottom) && records.length) {
            // ListView refines row heights after layout; settle at the bottom across frames.
            let frames = 0;
            this._bottomTick = this.messageList.add_tick_callback(() => {
                adjustment.value = Math.max(adjustment.lower, adjustment.upper - adjustment.page_size);
                if (++frames < 3) return GLib.SOURCE_CONTINUE;
                this._bottomTick = 0;
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _messageRow(message, cancellable) {
        const own = message.type !== 1;
        const outer = box(false, 8);
        outer.add_css_class('message-row');
        outer.valign = Gtk.Align.START;
        outer.vexpand = false;
        outer.margin_start = own ? 56 : 8;
        outer.margin_end = own ? 8 : 56;
        outer.margin_top = 4; outer.margin_bottom = 4;
        const bubble = box(true);
        bubble.valign = Gtk.Align.START;
        bubble.vexpand = false;
        bubble.halign = own ? Gtk.Align.END : Gtk.Align.START;
        bubble.hexpand = true;
        bubble.add_css_class('message-bubble');
        if (own) bubble.add_css_class('own');
        if (!own && (message.sender || this.active?.addresses?.length > 1))
            bubble.append(label(message.sender || message.addresses?.[0]?.address, 'message-author'));
        if (message.body) {
            const body = label('', 'message-text');
            body.label = URI.linkify(message.body.trimEnd());
            body.use_markup = true;
            body.wrap = true;
            body.wrap_mode = Pango.WrapMode.WORD_CHAR;
            body.max_width_chars = 56;
            body.selectable = true;
            bubble.append(body);
        }
        for (const part of (message.attachments || []).slice(0, 10)) {
            const name = part.unique_identifier || part.fileName || 'Attachment';
            if (!message.local && part.part_id !== undefined) {
                const save = new Gtk.Button({label: `Save ${GLib.path_get_basename(name)}`, css_classes: ['attachment-file']});
                save.connect('clicked', () => this.saveAttachment(part, save));
                bubble.append(save);
                if (typeof part.encoded_thumbnail === 'string' && part.encoded_thumbnail.length <= 131072) {
                    const picture = new Gtk.Picture({can_shrink: true, content_fit: Gtk.ContentFit.CONTAIN, height_request: 160});
                    bubble.prepend(picture);
                    try {
                        const stream = Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(GLib.base64_decode(part.encoded_thumbnail)));
                        this._imageLoads.set(cancellable, (this._imageLoads.get(cancellable) || 0) + 1);
                        GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, 280, 180, true, cancellable, (object, result) => {
                            try { const image = GdkPixbuf.Pixbuf.new_from_stream_finish(result); if (!cancellable.is_cancelled()) picture.paintable = Gdk.Texture.new_for_pixbuf(image); }
                            catch { /* A missing preview must not hide the file. */ }
                            finally {
                                const remaining = (this._imageLoads.get(cancellable) || 1) - 1;
                                if (remaining) this._imageLoads.set(cancellable, remaining); else this._imageLoads.delete(cancellable);
                                stream.close_async(GLib.PRIORITY_DEFAULT, null, null);
                            }
                        });
                    } catch { picture.visible = false; }
                }
            } else bubble.append(label(name, 'file-chip'));
        }
        const meta = label(`${time(message.date)}${message.status ? ` · ${message.status}` : ''}`, 'message-meta');
        meta.halign = Gtk.Align.END;
        meta.wrap = true;
        bubble.append(meta);
        if (message.error) {
            const edit = new Gtk.Button({label: 'Edit Message', css_classes: ['flat']});
            edit.connect('clicked', () => {
                this.composer.buffer.text = message.body;
                this.drafts.set(this.active.id, {text: message.body, attachments: message.attachments});
                this._showAttachments(); this._updateComposer();
            });
            bubble.append(edit);
        }
        outer.append(bubble);
        return outer;
    }

    _queueComposerHeight() {
        if (this._composerHeightSource || this._closed) return;
        this._composerHeightSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._composerHeightSource = 0;
            this._syncComposerHeight();
            this.inputScroll.add_tick_callback(() => { if (!this._closed) this._syncComposerHeight(); return GLib.SOURCE_REMOVE; });
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncComposerHeight() {
        const end = this.composer.get_iter_location(this.composer.buffer.get_end_iter());
        const height = end.y + end.height + this.composer.top_margin + this.composer.bottom_margin;
        const viewport = Math.max(32, Math.min(108, height));
        if (this.inputScroll.min_content_height !== viewport) this.inputScroll.min_content_height = viewport;
        const policy = height > 108 ? Gtk.PolicyType.AUTOMATIC : Gtk.PolicyType.NEVER;
        if (this.inputScroll.vscrollbar_policy !== policy) this.inputScroll.vscrollbar_policy = policy;
        if (height <= 108) {
            this.inputScroll.vadjustment.value = this.inputScroll.vadjustment.lower;
            this.composer.scroll_to_iter(this.composer.buffer.get_start_iter(), 0, true, 0, 0);
        }
    }

    _updateComposer() {
        const liveReply = this.active?.kind !== 'phone' || this.state.conversations.some(c => c.id === this.active.id);
        const available = Boolean(this.active && this.state.paired && this.state.connected && liveReply && (this.active.kind === 'phone' || this.state.sms));
        this.composer.sensitive = available;
        this.attachButton.sensitive = available && this.active?.kind !== 'phone' && this.state.mms && !this._loadingFiles;
        this.sendButton.sensitive = available && !this._loadingFiles && Boolean(this.composer.buffer.text.trim() || this._draft().attachments.length);
        this.placeholder.visible = !this.composer.buffer.text;
    }
    status(text) { if (!this._closed) { this.feedback.label = text; this.feedback.visible = Boolean(text); } }
    error(error) {
        if (this._closed || this.cancel.is_cancelled()) return;
        Gio.DBusError.strip_remote_error(error);
        this.status(error.message);
        this.toast.add_toast(new Adw.Toast({title: error.message, timeout: 5}));
    }

    _showAttachments() {
        clear(this.chips);
        for (const part of this._draft().attachments) {
            const chip = box(false, 6);
            chip.add_css_class('file-chip');
            const name = label(part.fileName); name.hexpand = true; name.ellipsize = Pango.EllipsizeMode.MIDDLE;
            chip.append(name);
            const remove = button('window-close-symbolic', 'Remove Attachment');
            remove.connect('clicked', () => {
                const parts = this._draft().attachments;
                parts.splice(parts.indexOf(part), 1); this._showAttachments(); this._updateComposer();
            });
            chip.append(remove); this.chips.append(chip);
        }
        this.chips.visible = Boolean(this._draft().attachments.length);
    }

    chooseFiles() {
        const chooser = new Gtk.FileDialog({title: 'Attach Files', modal: true});
        chooser.open_multiple(this, this.cancel, async (dialog, result) => {
            try {
                const files = dialog.open_multiple_finish(result);
                await this.loadFiles(Array.from({length: files.get_n_items()}, (_, i) => files.get_item(i)));
            } catch (e) { if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED)) this.error(e); }
        });
    }

    async loadFiles(files) {
        if (!this.active || this._loadingFiles) return;
        const draft = this._draft();
        const id = this.active.id;
        this._loadingFiles = true;
        this.status('Preparing attachments…');
        this._updateComposer();
        try {
            if (draft.attachments.length + files.length > Files.MAX_ATTACHMENTS) throw new Error('Choose at most 10 files.');
            let remaining = Files.MAX_ATTACHMENT_BYTES - draft.attachments.reduce((n, part) => n + part.size, 0);
            const prepared = [];
            for (const file of files) { const part = await Files.readAttachment(file, remaining, this.cancel); prepared.push(part); remaining -= part.size; }
            const current = this.drafts.get(id) || draft;
            current.attachments.push(...prepared);
            this.drafts.set(id, current);
            if (this.active?.id === id) { this._showAttachments(); this.status('MMS attachments ready. Carrier size limits may be lower.'); }
        } catch (e) { this.error(e); }
        finally { this._loadingFiles = false; if (!this._closed) this._updateComposer(); }
    }

    async saveAttachment(part, widget) {
        const dialog = new Gtk.FileDialog({title: 'Save Attachment', modal: true, initial_name: GLib.path_get_basename(part.unique_identifier)});
        dialog.save(this, this.cancel, async (chooser, result) => {
            try {
                const target = chooser.save_finish(result);
                const original = widget.label;
                widget.sensitive = false;
                widget.label = 'Downloading…';
                widget._originalLabel = original;
                const uri = await this.call('Download', '(s)', [JSON.stringify(part)]);
                const source = Gio.File.new_for_uri(uri);
                await new Promise((resolve, reject) => source.copy_async(target, Gio.FileCopyFlags.OVERWRITE, GLib.PRIORITY_DEFAULT,
                    this.cancel, null, (file, result) => { try { file.copy_finish(result); resolve(); } catch (e) { reject(e); } }));
                if (!this._closed) { widget.label = 'Saved'; this.status('Attachment saved.'); }
            } catch (e) { if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED)) this.error(e); }
            finally { if (!this._closed) { widget.sensitive = true; if (widget.label === 'Downloading…') widget.label = widget._originalLabel; } }
        });
    }

    async send() {
        if (!this.sendButton.sensitive || !this.active) return;
        const thread = this.active;
        const draft = this._draft();
        const text = this.composer.buffer.text;
        const localId = GLib.uuid_string_random();
        const pending = {thread: thread.id, body: text, attachments: draft.attachments.slice(), type: 4, date: Date.now(), status: 'Sending…', local: true};
        this.pending.set(localId, pending);
        this.composer.buffer.text = '';
        this.drafts.set(thread.id, {text: '', attachments: []});
        this._showAttachments(); this._updateComposer(); this._renderMessages(true);
        this.status('Sending to phone…');
        try {
            const request = {text, addresses: thread.addresses, subId: thread.subId,
                attachments: draft.attachments.map(({size, ...part}) => part)};
            if (thread.kind === 'phone') request.reply = thread.id;
            const result = JSON.parse(await this.call('Send', '(s)', [JSON.stringify(request)]));
            if (this._closed) return;
            this.pending.delete(localId);
            this.pending.set(result.id, pending);
            pending.status = result.accepted ? 'Reply handed to phone app' : 'Waiting for phone…';
            if (!result.accepted) pending.timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
                pending.timeout = 0; pending.error = true; pending.status = 'No confirmation. Check phone before retrying.';
                this._renderMessages(); return GLib.SOURCE_REMOVE;
            });
            if (this.earlyStatuses.has(result.id)) { this.sendStatus(result.id, ...this.earlyStatuses.get(result.id)); this.earlyStatuses.delete(result.id); }
            if (this.active?.id === thread.id) this._renderMessages();
            this.status(result.accepted ? 'Reply handed to phone app. Delivery is not confirmed.' : 'Waiting for phone acceptance…');
        } catch (e) { pending.error = true; pending.status = e.message; if (!this._closed) { this._renderMessages(); this.error(e); } }
    }

    sendStatus(id, status, message) {
        const pending = this.pending.get(id);
        if (!pending) {
            this.earlyStatuses.set(id, [status, message]);
            if (this.earlyStatuses.size > 100) this.earlyStatuses.delete(this.earlyStatuses.keys().next().value);
            return;
        }
        if (pending.timeout) GLib.source_remove(pending.timeout);
        pending.timeout = 0;
        pending.error = status === 'failed';
        pending.status = pending.error ? message : 'Handed to phone';
        if (this.active?.id === pending.thread) this._renderMessages();
        this.status(pending.error ? message : 'Handed to phone. Carrier delivery is not confirmed.');
    }

    async composeTo(addresses, body = undefined, serial = null) {
        const generation = this._selectionGeneration;
        const existing = await this.call('ResolveThread', '(s)', [JSON.stringify(addresses)]);
        if (generation !== this._selectionGeneration || (serial !== null && serial !== this._serial)) return;
        const record = this.state.conversations.find(c => c.id === existing);
        await this.openConversation(record || {id: `new:${addresses.map(a => a.address).join(',')}`, kind: 'new', addresses,
            title: addresses.map(a => a.address).join(', ')}, body);
    }

    newMessage() {
        const content = box(true, 12);
        content.margin_top = 12; content.margin_bottom = 18; content.margin_start = 18; content.margin_end = 18;
        const target = new Adw.EntryRow({title: 'Phone numbers, separated by commas'});
        const group = new Adw.PreferencesGroup(); group.add(target); content.append(group);
        const search = new Gtk.SearchEntry({placeholder_text: 'Find a contact', search_delay: 150});
        content.append(search);
        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
        const scroll = new Gtk.ScrolledWindow({child: list, min_content_height: 140, max_content_height: 260, propagate_natural_height: true});
        content.append(scroll);
        const note = label('New conversations use SMS or MMS.', 'dim-label');
        note.wrap = true; content.append(note);
        const start = new Gtk.Button({label: 'Start Conversation', css_classes: ['suggested-action']});
        content.append(start);
        const toolbar = new Adw.ToolbarView({content}); toolbar.add_top_bar(new Adw.HeaderBar());
        const dialog = new Adw.Dialog({title: 'New Message', child: toolbar, content_width: 420});
        let revision = 0;
        const find = async () => {
            const current = ++revision;
            try {
                const contacts = JSON.parse(await this.call('GetContacts', '(s)', [search.text]));
                if (current !== revision || !dialog.get_visible()) return;
                while (list.get_first_child()) list.remove(list.get_first_child());
                for (const contact of contacts) {
                    const row = new Adw.ActionRow({title: contact.name, subtitle: contact.number, activatable: true, use_markup: false});
                    row.connect('activated', () => { target.text = target.text ? `${target.text}, ${contact.number}` : contact.number; });
                    list.append(row);
                }
            } catch (e) { note.label = e.message; }
        };
        search.connect('search-changed', find);
        start.connect('clicked', async () => {
            try {
                const addresses = recipients(target.text);
                start.sensitive = false;
                note.label = 'Opening conversation…';
                await this.composeTo(addresses);
                dialog.close();
            } catch (e) { note.label = e.message; start.sensitive = true; }
        });
        dialog.present(this);
        find();
    }
});
