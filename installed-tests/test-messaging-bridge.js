// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {fixture, ID} from './fixtures/messaging4.js';
import {XML, INTERFACE, objectPath, recipients, page} from '../src/messaging/protocol.js';
globalThis._ = text => text;
function check(value, message) { if (!value) throw new Error(message); }
function rejects(fn) { let failed = false; try { fn(); } catch { failed = true; } check(failed, 'Expected validation failure'); }
const state = fixture();
const loop = new GLib.MainLoop(null, false);
let error;
const request = (method, signature = '()', values = []) => new Promise((resolve, reject) => Gio.DBus.session.call(
    Gio.DBus.session.get_unique_name(), objectPath(ID), INTERFACE, method,
    new GLib.Variant(signature, values), null, Gio.DBusCallFlags.NONE, 1000, null,
    (bus, result) => { try { resolve(bus.call_finish(result).deepUnpack()[0]); } catch (e) { reject(e); } }));
(async () => {
    try {
        Gio.DBusNodeInfo.new_for_xml(XML);
        rejects(() => objectPath('../bad'));
        check(recipients('+48111111111, +48222222222').length === 2, 'Group recipients');
        rejects(() => recipients(''));
        check(page([1, 2, 3], 0, 2).hasMore, 'Message paging');
        rejects(() => page([], 0, 101));
        const snapshot = JSON.parse(await request('GetState'));
        check(snapshot.conversations.length === 3 && snapshot.conversations.find(c => c.id === '1').title === 'Alice', 'Phone conversation names');
        check(snapshot.conversations.find(c => c.id === '2').preview === 'Attachment', 'Image-only MMS');
        await request('GetThread', '(suu)', ['1', 0, 50]);
        await request('GetThread', '(suu)', ['1', 0, 50]);
        check(state.sms.requested.length === 1 && state.sms.requested[0] === '1', 'Opening fetches phone history without a refresh loop');
        await request('Refresh');
        await request('GetThread', '(suu)', ['1', 0, 50]);
        check(state.sms.requested.length === 2, 'Explicit refresh fetches updated history');
        const replyId = state.bridge.trackReply({id: 'google-123', appName: 'Google Messages', title: 'RCS Friend', text: 'RCS text', requestReplyId: 'original-remote-input'});
        await request('Send', '(s)', [JSON.stringify({reply: replyId, text: 'RCS reply'})]);
        check(state.replies[0].uuid === 'original-remote-input' && state.sms.sent.length === 0, 'Phone reply never uses SMS sender');
        state.bridge.removeReply('google-123');
        let failed = false;
        try { await request('Send', '(s)', [JSON.stringify({reply: replyId, text: 'expired'})]); } catch { failed = true; }
        check(failed && state.sms.sent.length === 0, 'Expired RCS reply is rejected');
        await request('Send', '(s)', [JSON.stringify({addresses: recipients('+48111111111,+48222222222'), text: '', subId: 7,
            attachments: [{fileName: 'photo.jpg', mimeType: 'image/jpeg', base64EncodedFile: 'YWJj'}]})]);
        check(state.sms.sent[0].addresses.length === 2 && state.sms.sent[0].sub_id === 7, 'MMS retains recipients and SIM');
        check(await request('Download', '(s)', [JSON.stringify({part_id: 42, unique_identifier: 'photo.jpg'})]) === 'file:///tmp/fixture-attachment', 'Asynchronous attachment IPC');
        state.device.connected = false;
        failed = false;
        try { await request('Send', '(s)', [JSON.stringify({addresses: recipients('123'), text: 'offline'})]); } catch { failed = true; }
        check(failed, 'Disconnected send rejected');
        state.device.paired = false;
        check(JSON.parse(await request('GetState')).conversations.length === 0, 'Unpair hides private conversations');
        print('GTK4 messaging IPC: SMS/MMS/groups/SIM/replies/expiry/download/disconnect/unpair checks passed');
    } catch (e) { error = e; }
    finally { state.destroy(); loop.quit(); }
})();
loop.run();
if (error) throw error;
