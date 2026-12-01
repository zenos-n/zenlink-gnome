// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {messageRequest, messagePreview, attachmentKey, readAttachment, MAX_ATTACHMENT_BYTES} from '../src/service/utils/messaging.js';
globalThis._ = text => text;
function check(value) { if (!value) throw new Error('Messaging regression'); }
function rejects(fn) { let failed = false; try { fn(); } catch { failed = true; } check(failed); }
const addresses = [{address: '+48111111111'}, {address: '+48222222222'}];
const image = {fileName: 'photo.jpg', mimeType: 'image/jpeg', base64EncodedFile: 'YWJj'};
const request = messageRequest(addresses, '', [image], 7);
check(request.version === 2 && request.addresses.length === 2 && request.sub_id === 7);
check(request.attachments[0] === image && request.messageBody === '');
rejects(() => messageRequest(addresses, 'group', [], undefined, 1));
rejects(() => messageRequest([addresses[0]], '', [image], undefined, 1));
check(messageRequest([addresses[0]], 'legacy', [], undefined, 1).phoneNumber === addresses[0].address);
rejects(() => messageRequest(addresses, '', []));
rejects(() => messageRequest([], 'no recipients'));
rejects(() => messageRequest(addresses, '', [{...image, fileName: '../bad'}]));
rejects(() => messageRequest(addresses, '', [{...image, base64EncodedFile: '!abc'}]));
rejects(() => messageRequest(addresses, '', [{...image, base64EncodedFile: 'A'.repeat(4 * (MAX_ATTACHMENT_BYTES / 3 + 1))}]));
check(messageRequest(addresses, '', [{...image, base64EncodedFile: 'A'.repeat(4 * MAX_ATTACHMENT_BYTES / 3)}]).attachments.length === 1);
check(messagePreview({body: '', attachments: [image]}) === 'Attachment');
check(attachmentKey({part_id: 3, unique_identifier: 'photo.jpg'}) === '3:photo.jpg');
rejects(() => attachmentKey({part_id: -1, unique_identifier: 'photo.jpg'}));
const directory = GLib.dir_make_tmp('zenlink-message-test-XXXXXX');
const file = Gio.File.new_for_path(`${directory}/photo.jpg`);
GLib.file_set_contents(file.get_path(), 'abc');
const loop = new GLib.MainLoop(null, false);
let failure;
(async () => {
    try {
        const part = await readAttachment(file);
        check(part.base64EncodedFile === 'YWJj' && part.fileName === 'photo.jpg' && part.size === 3);
        let failed = false;
        try { await readAttachment(file, 2); } catch { failed = true; }
        check(failed);
    } catch (e) { failure = e; }
    finally { file.delete(null); Gio.File.new_for_path(directory).delete(null); loop.quit(); }
})();
loop.run();
if (failure) throw failure;
print('MMS group/attachments/SIM/legacy/limits and asynchronous file reading passed');
