// SPDX-License-Identifier: GPL-2.0-or-later
// Synthetic phone data only. Never contacts a LAN backend or a real device.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import MessagingBridge from '../../src/service/utils/messagingBridge.js';
import {BUS_NAME} from '../../src/messaging/protocol.js';
import {messageRequest} from '../../src/service/utils/messaging.js';

export const ID = '11111111111111111111111111111111';
const Device = GObject.registerClass({Properties: {
    connected: GObject.ParamSpec.boolean('connected', '', '', GObject.ParamFlags.READWRITE, true),
    paired: GObject.ParamSpec.boolean('paired', '', '', GObject.ParamFlags.READWRITE, true),
}}, class FixturePhone extends GObject.Object {
    _init() {
        super._init({connected: true, paired: true});
        this.id = ID;
        this.name = 'Fixture Phone';
        this._plugins = new Map();
        this.launches = [];
        this.contacts = {contacts: [{name: 'Alice', numbers: [{value: '+48111111111'}]}, {name: 'Bob', numbers: [{value: '+48222222222'}]}], fetch() {}};
    }
    launchProcess(args) { this.launches.push(args); }
});
const SMS = GObject.registerClass({Properties: {
    threads: GObject.param_spec_variant('threads', '', '', new GLib.VariantType('a{sv}'), null, GObject.ParamFlags.READABLE),
}, Signals: {'send-status': {param_types: [GObject.TYPE_STRING, GObject.TYPE_STRING, GObject.TYPE_STRING]}}}, class FixtureSMS extends GObject.Object {
    _init() { super._init(); this._threads = {}; this._version = 2; this.sent = []; this.requested = []; }
    get threads() { return this._threads; }
    sendMessage(addresses, text, event, force, subId, attachments) {
        const request = messageRequest(addresses, text, attachments, subId);
        this.sent.push(request);
        this.lastId = GLib.uuid_string_random();
        return this.lastId;
    }
    getThreadIdForAddresses(addresses) {
        return Object.keys(this.threads).find(id => JSON.stringify(this.threads[id][0].addresses) === JSON.stringify(addresses)) || '';
    }
    _requestConversations() {}
    _requestConversation(id) { this.requested.push(id); }
    getAttachment() { return Promise.resolve(Gio.File.new_for_path('/tmp/fixture-attachment')); }
});

export function fixture(count = 3) {
    const device = new Device();
    const sms = new SMS();
    const now = Date.now();
    for (let i = 0; i < count; i++) {
        const id = String(i + 1);
        sms.threads[id] = [{_id: i, thread_id: id, date: now - i * 60000, type: 1, read: i % 2, sub_id: 7,
            addresses: [{address: i === 0 ? '+48111111111' : `+482${String(i).padStart(8, '0')}`}],
            body: i === 0 ? 'Hello from Alice 👋' : `Conversation ${id}`, attachments: []}];
    }
    sms.threads['2'][0] = {...sms.threads['2'][0], body: '',
        addresses: [{address: '+48111111111'}, {address: '+48222222222'}],
        attachments: [{part_id: 42, mime_type: 'image/jpeg', unique_identifier: 'photo.jpg'}]};
    const bridge = new MessagingBridge(device, {MESSAGING_EXEC: '/mock/zenlink-messages'});
    bridge.attachSMS(sms);
    const replies = [];
    device._plugins.set('sms', sms);
    device._plugins.set('notification', {replyNotification: (uuid, text) => replies.push({uuid, text}), _requestNotifications() {}});
    const owner = Gio.bus_own_name_on_connection(Gio.DBus.session, BUS_NAME, Gio.BusNameOwnerFlags.NONE, null, null);
    return {device, sms, bridge, replies, destroy() { bridge.destroy(); Gio.bus_unown_name(owner); }};
}
