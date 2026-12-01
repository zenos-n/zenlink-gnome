// SPDX-FileCopyrightText: GSConnect Developers https://github.com/GSConnect
//
// SPDX-License-Identifier: GPL-2.0-or-later

import * as Utils from '../fixtures/utils.js';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';


const Packets = {
    summary: {
        type: 'kdeconnect.sms.messages',
        body: {
            messages: [
                {
                    addresses: [
                        {
                            address: '555-555-5555',
                        },
                    ],
                    body: 'incoming message of thread 1',
                    date: 1588334621800,
                    type: 1,
                    read: 0,
                    thread_id: 1,
                    _id: 1,
                    sub_id: 1,
                    event: 1,
                },
                {
                    addresses: [
                        {
                            address: '555-555-5556',
                        },
                    ],
                    body: 'incoming message of thread 2',
                    date: 1588334621500,
                    type: 1,
                    read: 0,
                    thread_id: 2,
                    _id: 3,
                    sub_id: 1,
                    event: 1,
                },
            ],
            version: 2,
        },
    },
    thread_one: {
        type: 'kdeconnect.sms.messages',
        body: {
            messages: [
                {
                    addresses: [
                        {
                            address: '555-555-5555',
                        },
                    ],
                    body: 'incoming message of thread 1',
                    date: 1588334621800,
                    type: 1,
                    read: 0,
                    thread_id: 1,
                    _id: 1,
                    sub_id: 1,
                    event: 1,
                },
                {
                    addresses: [
                        {
                            address: '555-555-5555',
                        },
                    ],
                    body: 'outgoing message of thread 1',
                    date: 1588334621700,
                    type: 2,
                    read: 0,
                    thread_id: 1,
                    _id: 2,
                    sub_id: 1,
                    event: 1,
                },
            ],
            version: 2,
        },
    },
    thread_two: {
        type: 'kdeconnect.sms.messages',
        body: {
            messages: [
                {
                    addresses: [
                        {
                            address: '555-555-5556',
                        },
                    ],
                    body: 'incoming message of thread 2',
                    date: 1588334621500,
                    type: 1,
                    read: 0,
                    thread_id: 2,
                    _id: 3,
                    sub_id: 1,
                    event: 1,
                },
                {
                    addresses: [
                        {
                            address: '555-555-5556',
                        },
                    ],
                    body: 'outgoing message of thread 2',
                    date: 1588334621400,
                    type: 2,
                    read: 0,
                    thread_id: 2,
                    _id: 4,
                    sub_id: 1,
                    event: 1,
                },
            ],
            version: 2,
        },
    },
};


/**
 * Mocked packet handling for the test device
 *
 * @param {object} packet - a KDE Connect protocol packet
 */
function handlePacket(packet) {
    switch (packet.type) {
        case 'kdeconnect.sms.request_conversations':
            this.sendPacket(Packets.summary);
            break;

        case 'kdeconnect.sms.request_conversation':
            if (packet.body.threadID === '1')
                this.sendPacket(Packets.thread_one);

            else if (packet.body.threadID === '2')
                this.sendPacket(Packets.thread_two);

            break;
        case 'kdeconnect.sms.request_attachment': {
            const transfer = this.createTransfer();
            transfer.addFile({type: 'kdeconnect.sms.attachment_file', body: {
                filename: packet.body.unique_identifier, part_id: packet.body.part_id,
            }}, Utils.getDataFile('album.png'));
            transfer.start().catch(logError);
            break;
        }
    }
}


describe('The sms plugin', function () {
    let testRig;
    let localPlugin;
    let remoteDevice;

    beforeAll(async function () {
        testRig = new Utils.TestRig();
        await testRig.prepare({
            localDevice: {
                incomingCapabilities: [
                    'kdeconnect.sms.messages',
                    'kdeconnect.sms.attachment_file',
                    'kdeconnect.sms.request_attachment',
                    'kdeconnect.sms.request',
                    'kdeconnect.sms.request_conversation',
                    'kdeconnect.sms.request_conversations',
                ],
                outgoingCapabilities: [
                    'kdeconnect.sms.messages',
                    'kdeconnect.sms.attachment_file',
                    'kdeconnect.sms.request_attachment',
                    'kdeconnect.sms.request',
                    'kdeconnect.sms.request_conversation',
                    'kdeconnect.sms.request_conversations',
                ],
            },
            remoteDevice: {
                incomingCapabilities: [
                    'kdeconnect.sms.messages',
                    'kdeconnect.sms.attachment_file',
                    'kdeconnect.sms.request_attachment',
                    'kdeconnect.sms.request',
                    'kdeconnect.sms.request_conversation',
                    'kdeconnect.sms.request_conversations',
                ],
                outgoingCapabilities: [
                    'kdeconnect.sms.messages',
                    'kdeconnect.sms.attachment_file',
                    'kdeconnect.sms.request_attachment',
                    'kdeconnect.sms.request',
                    'kdeconnect.sms.request_conversation',
                    'kdeconnect.sms.request_conversations',
                ],
            },
        });
        testRig.setPaired(true);

        remoteDevice = testRig.remoteDevice;
        remoteDevice.handlePacket = handlePacket.bind(remoteDevice);
    });

    afterAll(function () {
        testRig.destroy();
    });

    beforeEach(function () {
        if (localPlugin)
            spyOn(localPlugin, 'handlePacket').and.callThrough();
    });

    it('can be loaded', async function () {
        await testRig.loadPlugins();

        localPlugin = testRig.localDevice._plugins.get('sms');

        expect(localPlugin).toBeDefined();
    });

    it('enables its GActions when connected', function () {
        spyOn(localPlugin, '_requestConversations');

        testRig.setConnected(true);

        for (const action in localPlugin._meta.actions)
            expect(localPlugin.device.get_action_enabled(action)).toBeTrue();
    });

    it('requests messages when connected', function () {
        spyOn(localPlugin, '_requestConversations');

        localPlugin.connected();
        expect(localPlugin._requestConversations).toHaveBeenCalled();
    });

    it('can request a list of conversations', async function () {
        spyOn(localPlugin, '_handleDigest');

        localPlugin._requestConversations();

        await localPlugin.awaitPacket('kdeconnect.sms.messages');
        expect(localPlugin._handleDigest).toHaveBeenCalled();
    });

    it('can request full conversations', async function () {
        spyOn(localPlugin, '_handleDigest').and.callThrough();
        spyOn(localPlugin, '_handleThread').and.callThrough();
        spyOn(localPlugin, '_requestConversation').and.callThrough();

        localPlugin._requestConversations();

        await localPlugin.awaitPacket('kdeconnect.sms.messages');
        expect(localPlugin._handleDigest).toHaveBeenCalled();
        expect(localPlugin._requestConversation).toHaveBeenCalledTimes(2);

        localPlugin.handlePacket.calls.reset();

        await localPlugin.awaitPacket('kdeconnect.sms.messages');
        expect(localPlugin._handleThread).toHaveBeenCalled();
    });

    it('only requests new or updated converations', async function () {
        spyOn(localPlugin, '_handleDigest').and.callThrough();
        spyOn(localPlugin, '_handleThread').and.callThrough();
        spyOn(localPlugin, '_requestConversation').and.callThrough();

        localPlugin._requestConversations();

        await localPlugin.awaitPacket('kdeconnect.sms.messages');
        expect(localPlugin._handleDigest).toHaveBeenCalled();

        expect(localPlugin._requestConversation).not.toHaveBeenCalled();
    });

    it('can send SMS messages', async function () {
        spyOn(remoteDevice, 'handlePacket').and.callThrough();

        localPlugin.sendSms('555-555-5555', 'message body');

        await remoteDevice.awaitPacket('kdeconnect.sms.request', {
            sendSms: true,
            phoneNumber: '555-555-5555',
            messageBody: 'message body',
        });
    });

    it('sends MMS with every recipient, attachment and selected SIM', function () {
        spyOn(localPlugin.device, 'sendPacket');
        localPlugin._version = 2;
        const addresses = [{address: '+48111111111'}, {address: '+48222222222'}];
        const attachment = {fileName: 'photo.jpg', mimeType: 'image/jpeg', base64EncodedFile: 'YWJj'};
        localPlugin.sendMessage(addresses, '', 1, false, 7, [attachment]);
        const packet = localPlugin.device.sendPacket.calls.mostRecent().args[0];
        expect(packet.body.addresses).toEqual(addresses);
        expect(packet.body.attachments).toEqual([attachment]);
        expect(packet.body.sub_id).toBe(7);
        expect(packet.body.version).toBe(2);
    });

    it('renders image-only group MMS and feedback in under 400ms', async function () {
        Gtk.init(null);
        Gtk.IconTheme.get_default().add_resource_path('/org/zenos/ZenLink/icons');
        spyOn(localPlugin, '_requestConversations');
        spyOn(localPlugin.device.contacts, 'fetch').and.returnValue(Promise.resolve());
        const packet = JSON.parse(JSON.stringify(Packets.thread_one));
        const message = packet.body.messages[0];
        message.thread_id = 'mms-test';
        message.body = '';
        message.addresses.push({address: '555-555-5556'});
        message.attachments = [{part_id: 7, unique_identifier: 'photo.jpg', mime_type: 'image/jpeg'}];
        packet.body.messages = [message];
        const started = GLib.get_monotonic_time();
        localPlugin.handlePacket(packet);
        const window = localPlugin.window;
        window.show_all();
        await Promise.idle();
        const row = window.thread_list.get_children().find(item => item.thread_id === 'mms-test');
        expect(row).toBeDefined();
        row.emit('activate');
        await Promise.idle();
        const conversation = window.stack.visible_child;
        expect(conversation.addresses.length).toBe(2);
        expect(conversation.entry.sensitive).toBeTrue();
        const coldMs = (GLib.get_monotonic_time() - started) / 1000;
        expect(coldMs).toBeLessThan(400);
        const file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_cache_dir(), 'large-message.bin']));
        GLib.mkdir_with_parents(GLib.get_user_cache_dir(), 0o700);
        GLib.file_set_contents(file.get_path(), new Uint8Array(3 * 1024 * 1024).fill(120));
        const slowFile = {
            query_info_async(attributes, flags, priority, cancellable, callback) {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                    file.query_info_async(attributes, flags, priority, cancellable, callback);
                    return GLib.SOURCE_REMOVE;
                });
            },
            read_async: (...args) => file.read_async(...args),
        };
        let lastTick = GLib.get_monotonic_time();
        let longestGap = 0;
        const heartbeat = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
            const now = GLib.get_monotonic_time();
            longestGap = Math.max(longestGap, (now - lastTick) / 1000);
            lastTick = now;
            return GLib.SOURCE_CONTINUE;
        });
        const preparationStart = GLib.get_monotonic_time();
        const preparing = conversation._loadAttachments([slowFile]);
        await Promise.idle();
        expect(conversation.status_label.label).toContain('Preparing');
        expect((GLib.get_monotonic_time() - preparationStart) / 1000).toBeLessThan(400);
        await preparing;
        await file.delete_async(GLib.PRIORITY_DEFAULT, null);
        GLib.source_remove(heartbeat);
        expect(longestGap).toBeLessThan(400);
        expect(conversation._attachments.length).toBe(1);
        spyOn(localPlugin, 'sendMessage').and.returnValue('test-request');
        conversation.entry.text = 'Test group';
        const sendStart = GLib.get_monotonic_time();
        conversation._onSendMessage();
        await Promise.idle();
        expect(conversation.status_label.label).toContain('Sending');
        expect((GLib.get_monotonic_time() - sendStart) / 1000).toBeLessThan(400);
        print(`# Messaging cold feedback ${coldMs.toFixed(1)} ms; slow-file max UI gap ${longestGap.toFixed(1)} ms`);
        localPlugin.emit('send-status', 'test-request', 'failed', 'Carrier unavailable');
        expect(conversation.status_label.label).toBe('Carrier unavailable');
        window.destroy();
    });

    it('downloads MMS attachments over the real test transport', async function () {
        const part = {part_id: 7, unique_identifier: 'album.png'};
        const promise = localPlugin.getAttachment(part);
        expect(localPlugin.getAttachment(part)).toBe(promise);
        const file = await promise;
        const bytes = await file.load_contents_async(null);
        const original = Utils.getDataFile('album.png').load_contents(null)[1];
        expect(bytes[0]).toEqual(original);
        expect(localPlugin._attachments.size).toBe(0);
        await file.delete_async(GLib.PRIORITY_DEFAULT, null);
    });

    it('disables its GActions when disconnected', function () {
        testRig.setConnected(false);

        for (const action in localPlugin._meta.actions)
            expect(localPlugin.device.get_action_enabled(action)).toBeFalse();
    });
});
