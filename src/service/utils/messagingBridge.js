// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {XML, objectPath, page} from '../../messaging/protocol.js';
import {attachmentKey, messagePreview} from './messaging.js';

const normalize = number => String(number).replace(/[\s()+.-]/g, '');

/** Local UI adapter. Phone permissions and all wire operations stay in the device service. */
export default class MessagingBridge {
    constructor(device, config = {}) {
        this.device = device;
        this.config = config;
        this.replies = new Map();
        this.requestedThreads = new Set();
        this.opening = {serial: 0};
        const implementation = {DownloadAsync: this.DownloadAsync.bind(this)};
        for (const method of ['GetState', 'GetThread', 'GetContacts', 'ResolveThread', 'Send', 'Refresh']) {
            implementation[`${method}Async`] = (parameters, invocation) => {
                try {
                    const result = this[method](...parameters);
                    invocation.return_value(new GLib.Variant(method === 'Refresh' ? '()' : '(s)', method === 'Refresh' ? [] : [result]));
                } catch (e) { invocation.return_dbus_error('org.zenos.ZenLink.Messaging.Error', e.message); }
            };
        }
        this.exported = Gio.DBusExportedObject.wrapJSObject(XML, implementation);
        this.exported.export(Gio.DBus.session, objectPath(device.id));
        this._connected = device.connect('notify::connected', () => { this.requestedThreads.clear(); this.changed(); });
        this._paired = device.connect('notify::paired', () => {
            if (!device.paired) this.replies.clear();
            this.changed();
        });
    }

    attachSMS(plugin) {
        this.detachSMS(this.sms);
        this.sms = plugin;
        this._threads = plugin.connect('notify::threads', () => this.changed());
        this._status = plugin.connect('send-status', (p, id, status, message) => {
            this.exported.emit_signal('SendStatus', new GLib.Variant('(sss)', [id, status, message]));
        });
        this.changed();
    }

    detachSMS(plugin) {
        if (!plugin || this.sms !== plugin) return;
        plugin.disconnect(this._threads);
        plugin.disconnect(this._status);
        this.sms = null;
        this.changed();
    }

    changed() {
        // Multiple packets in a conversation update need only one UI refresh.
        if (this._changed || this._destroyed) return;
        this._changed = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
            this._changed = 0;
            this.exported.emit_signal('Changed', null);
            return GLib.SOURCE_REMOVE;
        });
    }

    _requirePhone() {
        if (!this.device.paired || !this.device.connected) throw new Error('Phone is disconnected or unpaired.');
    }

    _names() {
        const index = new Map();
        for (const contact of this.device.contacts.contacts || [])
            for (const number of contact.numbers || []) index.set(normalize(number.value), contact.name);
        return index;
    }

    _summary(thread, names) {
        const last = thread[thread.length - 1];
        const addresses = last.addresses || [];
        return {
            id: String(last.thread_id), kind: 'sms', addresses,
            title: addresses.map(a => names.get(normalize(a.address)) || a.address).join(', '),
            preview: messagePreview(last), date: last.date,
            unread: last.type === 1 && last.read === 0, subId: last.sub_id,
        };
    }

    GetState() {
        const conversations = [];
        if (this.device.paired) {
            const names = this._names();
            for (const thread of Object.values(this.sms?.threads || {}))
                if (thread.length) conversations.push(this._summary(thread, names));
            for (const reply of this.replies.values()) conversations.push({...reply.summary});
        }
        conversations.sort((a, b) => b.date - a.date);
        return JSON.stringify({
            deviceId: this.device.id, name: this.device.name,
            connected: this.device.connected, paired: this.device.paired,
            sms: Boolean(this.sms), mms: this.sms?._version >= 2,
            conversations, opening: this.opening,
        });
    }

    GetThread(id, offset, limit) {
        if (!this.device.paired) throw new Error('Phone is unpaired.');
        if (this.sms && this.device.connected && this.sms.threads[id] && !this.requestedThreads.has(id)) {
            this.requestedThreads.add(id);
            this.sms._requestConversation(id);
        }
        const thread = this.replies.get(id)?.messages || this.sms?.threads[id] || [];
        return JSON.stringify(page(thread, offset, limit));
    }

    GetContacts(query) {
        if (!this.device.paired) throw new Error('Phone is unpaired.');
        if (query.length > 256) throw new Error('Search is too long.');
        const search = query.toLocaleLowerCase();
        const result = [];
        for (const contact of this.device.contacts.contacts || []) {
            for (const number of contact.numbers || []) {
                if (`${contact.name} ${number.value}`.toLocaleLowerCase().includes(search))
                    result.push({name: contact.name, number: number.value});
                if (result.length >= 100) return JSON.stringify(result);
            }
        }
        return JSON.stringify(result);
    }

    ResolveThread(json) {
        if (!this.device.paired) throw new Error('Phone is unpaired.');
        if (json.length > 32768) throw new Error('Too many recipients.');
        const addresses = JSON.parse(json);
        if (!Array.isArray(addresses) || addresses.length > 100) throw new Error('Invalid recipients.');
        return this.sms?.getThreadIdForAddresses(addresses) || '';
    }

    Send(json) {
        this._requirePhone();
        if (json.length > 5 * 1024 * 1024) throw new Error('Message is too large.');
        const request = JSON.parse(json);
        if (request.reply) {
            const reply = this.replies.get(request.reply);
            if (!reply || !this.device._plugins.has('notification')) throw new Error('This phone-app reply has expired. Wait for a new notification.');
            if (request.attachments?.length) throw new Error('Phone-app notification replies support text only.');
            if (typeof request.text !== 'string' || !request.text.trim() || request.text.length > 16384) throw new Error('Enter a shorter message.');
            this.device._plugins.get('notification').replyNotification(reply.uuid, request.text);
            return JSON.stringify({id: GLib.uuid_string_random(), accepted: true});
        }
        if (!this.sms) throw new Error('Enable SMS permission and messaging on the phone.');
        const id = this.sms.sendMessage(request.addresses, request.text, 1, false, request.subId, request.attachments || []);
        return JSON.stringify({id, accepted: false});
    }

    async DownloadAsync([json], invocation) {
        try {
            this._requirePhone();
            if (!this.sms || json.length > 32768) throw new Error('Attachment is unavailable.');
            const part = JSON.parse(json);
            attachmentKey(part);
            const file = await this.sms.getAttachment(part);
            invocation.return_value(new GLib.Variant('(s)', [file.get_uri()]));
        } catch (e) { invocation.return_dbus_error('org.zenos.ZenLink.Messaging.Error', e.message); }
    }

    Refresh() {
        this._requirePhone();
        this.requestedThreads.clear();
        this.sms?._requestConversations();
        this.device._plugins.get('notification')?._requestNotifications();
        this.device.contacts.fetch();
    }

    trackReply(body) {
        if (!body.requestReplyId || typeof body.id !== 'string') return;
        const id = `phone:${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, body.id, -1)}`;
        const date = Number(body.time) || Date.now();
        const conversation = Array.isArray(body.conversation) ? body.conversation.slice(-50) : [{sender: body.title, content: body.text}];
        this.replies.set(id, {
            uuid: body.requestReplyId, notificationId: body.id,
            summary: {id, kind: 'phone', title: body.title || body.appName, appName: body.appName,
                preview: String(body.text || ''), date, unread: true, addresses: []},
            messages: conversation.map((m, i) => ({_id: `notification-${i}`, body: String(m.content || ''),
                sender: String(m.sender || body.title || ''), date, type: 1})),
        });
        // Only live notification actions are retained; history stays in the phone app.
        if (this.replies.size > 100) this.replies.delete(this.replies.keys().next().value);
        this.changed();
        return id;
    }

    removeReply(notificationId) {
        for (const [id, reply] of this.replies)
            if (reply.notificationId === notificationId) this.replies.delete(id);
        this.changed();
    }

    openReply(uuid, notification = {}) {
        let id = [...this.replies].find(([, reply]) => reply.uuid === uuid)?.[0];
        if (!id) id = this.trackReply({...notification, id: uuid, requestReplyId: uuid});
        this._open({thread: id});
        this.present();
    }

    _open(value) {
        this.opening = {...value, serial: this.opening.serial + 1};
        this.exported.emit_signal('Open', new GLib.Variant('(s)', [JSON.stringify(this.opening)]));
    }

    present() {
        const binary = this.config.MESSAGING_EXEC;
        if (binary) this.device.launchProcess([binary, '--device', this.device.id]);
        else this.device.launchProcess(['gjs', '-m', `${this.config.PACKAGE_DATADIR}/messaging/main.js`, '--device', this.device.id]);
    }

    setContacts(contacts) {
        const addresses = Object.keys(contacts).map(address => ({address}));
        this._open({addresses, thread: this.sms?.getThreadIdForAddresses(addresses) || ''});
    }

    setMessage(body) { this._open({body}); }
    compose(addresses, body = '') { this._open({addresses, body}); this.present(); }
    getConversationForMessage() { return null; }

    destroy() {
        this._destroyed = true;
        this.detachSMS(this.sms);
        if (this._changed) GLib.source_remove(this._changed);
        this.device.disconnect(this._connected);
        this.device.disconnect(this._paired);
        this.exported.unexport();
    }
}
