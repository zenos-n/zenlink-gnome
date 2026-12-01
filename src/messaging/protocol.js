// SPDX-License-Identifier: GPL-2.0-or-later
export const BUS_NAME = 'org.zenos.ZenLink';
export const INTERFACE = 'org.zenos.ZenLink.Messaging';
export const XML = `<node><interface name="${INTERFACE}">
  <method name="GetState"><arg direction="out" type="s"/></method>
  <method name="GetThread"><arg direction="in" type="s"/><arg direction="in" type="u"/><arg direction="in" type="u"/><arg direction="out" type="s"/></method>
  <method name="GetContacts"><arg direction="in" type="s"/><arg direction="out" type="s"/></method>
  <method name="ResolveThread"><arg direction="in" type="s"/><arg direction="out" type="s"/></method>
  <method name="Send"><arg direction="in" type="s"/><arg direction="out" type="s"/></method>
  <method name="Download"><arg direction="in" type="s"/><arg direction="out" type="s"/></method>
  <method name="Refresh"/>
  <signal name="Changed"/>
  <signal name="Open"><arg type="s"/></signal>
  <signal name="SendStatus"><arg type="s"/><arg type="s"/><arg type="s"/></signal>
</interface></node>`;

export function objectPath(id) {
    if (!/^[a-zA-Z0-9_-]{32,38}$/.test(id)) throw new Error('Invalid device ID');
    return `/org/zenos/ZenLink/Messaging/d${id.replace(/-/g, '_')}`;
}

export function recipients(text) {
    const addresses = [...new Set(text.split(/[,;\n]/).map(s => s.trim()).filter(Boolean))];
    if (!addresses.length || addresses.length > 100 || addresses.some(a => a.length > 256 || /[\x00-\x1f]/.test(a)))
        throw new Error('Enter phone numbers separated by commas.');
    return addresses.map(address => ({address}));
}

export function page(messages, offset, limit) {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100)
        throw new Error('Invalid message page');
    const end = Math.max(0, messages.length - offset);
    const start = Math.max(0, end - limit);
    return {messages: messages.slice(start, end), hasMore: start > 0, offset: offset + end - start, total: messages.length};
}

export function messageKey(message) {
    return `${Array.isArray(message.attachments) ? 'mms' : 'sms'}:${message._id ?? message.date}:${message.type}`;
}
