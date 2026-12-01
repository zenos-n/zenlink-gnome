// SPDX-License-Identifier: GPL-2.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
export const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;

export function messagePreview(message) {
    return message.body || ((message.attachments?.length) ? _('Attachment') : '');
}

export function messageRequest(addresses, text, attachments = [], subId = undefined, version = 2) {
    if (!Array.isArray(addresses) || addresses.length < 1 || addresses.length > 100 ||
        addresses.some(a => typeof a.address !== 'string' || !a.address.trim() ||
            a.address.length > 256 || /[\x00-\x1f]/.test(a.address)))
        throw new Error(_('Choose valid recipients.'));
    if (typeof text !== 'string' || text.length > 16384 || (!text.trim() && !attachments.length))
        throw new Error(_('Add a message or attachment.'));
    if (version < 2) {
        if (addresses.length > 1 || attachments.length)
            throw new Error(_('Update the phone app to send MMS.'));
        return {sendSms: true, phoneNumber: addresses[0].address, messageBody: text};
    }
    if (attachments.length > MAX_ATTACHMENTS)
        throw new Error(_('Too many attachments.'));
    let total = 0;
    for (const part of attachments) {
        if (typeof part.fileName !== 'string' || !part.fileName || part.fileName.length > 255 ||
            /[/\\\x00-\x1f]/.test(part.fileName) ||
            typeof part.mimeType !== 'string' || !/^[\w.+-]+\/[\w.+-]+$/.test(part.mimeType) ||
            typeof part.base64EncodedFile !== 'string' ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(part.base64EncodedFile))
            throw new Error(_('Invalid attachment.'));
        total += part.base64EncodedFile.length * 3 / 4 -
            (part.base64EncodedFile.endsWith('==') ? 2 : part.base64EncodedFile.endsWith('=') ? 1 : 0);
    }
    if (total > MAX_ATTACHMENT_BYTES)
        throw new Error(_('Attachments must total 3 MiB or less. Your carrier may allow less.'));
    const body = {version: 2, addresses, messageBody: text, attachments};
    if (Number.isInteger(subId) && subId >= 0)
        body.sub_id = subId;
    return body;
}

// Bounded asynchronous reads keep slow files and large selections off the UI path.
export async function readAttachment(file, remaining = MAX_ATTACHMENT_BYTES, cancellable = null) {
    const info = await new Promise((resolve, reject) => file.query_info_async(
        'standard::size,standard::type,standard::content-type,standard::name',
        Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable, (f, result) => {
            try { resolve(f.query_info_finish(result)); } catch (e) { reject(e); }
        }));
    if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > remaining)
        throw new Error(_('Attachments must total 3 MiB or less. Your carrier may allow less.'));
    const stream = await new Promise((resolve, reject) => file.read_async(
        GLib.PRIORITY_DEFAULT, cancellable, (f, result) => {
            try { resolve(f.read_finish(result)); } catch (e) { reject(e); }
        }));
    try {
        const chunks = [];
        let length = 0;
        while (true) {
            const bytes = await new Promise((resolve, reject) => stream.read_bytes_async(
                Math.min(65536, remaining - length + 1), GLib.PRIORITY_DEFAULT,
                cancellable, (s, result) => {
                    try { resolve(s.read_bytes_finish(result)); } catch (e) { reject(e); }
                }));
            if (!bytes.get_size()) break;
            length += bytes.get_size();
            if (length > remaining) throw new Error(_('Attachment is too large.'));
            chunks.push(bytes.get_data());
        }
        const data = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
        return {
            fileName: info.get_name(),
            mimeType: Gio.content_type_get_mime_type(info.get_content_type()) || 'application/octet-stream',
            base64EncodedFile: GLib.base64_encode(data),
            size: length,
        };
    } finally { stream.close_async(GLib.PRIORITY_DEFAULT, null, null); }
}

export function attachmentKey(part) {
    if (!Number.isSafeInteger(part.part_id) || part.part_id < 0 ||
        typeof part.unique_identifier !== 'string' || !part.unique_identifier ||
        part.unique_identifier.length > 255)
        throw new Error(_('Invalid attachment.'));
    return `${part.part_id}:${part.unique_identifier}`;
}
