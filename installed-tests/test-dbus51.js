// SPDX-License-Identifier: GPL-2.0-or-later
// Run on a private session bus, with wl-copy/wl-paste fixtures on PATH.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as DBus from '../src/service/utils/dbus.js';
import {Clipboard} from '../src/wl_clipboard.js';

const check = (v, message) => {if (!v) throw Error(message);};
const pause = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {resolve(); return GLib.SOURCE_REMOVE;}));
const bus = Gio.DBus.session;
const call = (destination, path, iface, method, parameters = null) => new Promise((resolve, reject) => {
    bus.call(destination, path, iface, method, parameters, null, Gio.DBusCallFlags.NONE, 1500, null,
        (connection, result) => {try {resolve(connection.call_finish(result));} catch (e) {reject(e);}});
});
const info = Gio.DBusNodeInfo.new_for_xml(`<node><interface name="org.zenos.Test">
<method name="Echo"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
<method name="Async"><arg type="s" direction="out"/></method>
<property name="Volume" type="d" access="readwrite"/>
<signal name="Changed"><arg type="s"/></signal>
</interface></node>`).interfaces[0];
const Subject = GObject.registerClass({Properties: {'volume': GObject.ParamSpec.double('volume','volume','volume',GObject.ParamFlags.READWRITE,0,1,0)},
    Signals: {'Changed': {param_types: [GObject.TYPE_STRING]}}}, class Subject extends GObject.Object {
    Echo(text) {return text;}
    AsyncAsync(_args, invocation) {invocation.return_value(new GLib.Variant('(s)', ['async']));}
});
const subject = new Subject();
const impl = DBus.wrapObject(info, subject);
impl.export(bus, '/org/zenos/Test');
check((await call(bus.unique_name, '/org/zenos/Test', 'org.zenos.Test', 'Echo', new GLib.Variant('(s)', ['hello']))).deepUnpack()[0] === 'hello','method result');
check((await call(bus.unique_name, '/org/zenos/Test', 'org.zenos.Test', 'Async')).deepUnpack()[0] === 'async','async method result');
await call(bus.unique_name, '/org/zenos/Test', 'org.freedesktop.DBus.Properties', 'Set', new GLib.Variant('(ssv)', ['org.zenos.Test','Volume',new GLib.Variant('d',0.75)]));
check(subject.volume === 0.75,'DBus property setter');
const value = await call(bus.unique_name, '/org/zenos/Test','org.freedesktop.DBus.Properties','Get',new GLib.Variant('(ss)',['org.zenos.Test','Volume']));
check(value.deepUnpack()[0].get_double() === 0.75,'DBus property getter');
let changed = false;
const signalId = bus.signal_subscribe(bus.unique_name,'org.zenos.Test','Changed','/org/zenos/Test',null,Gio.DBusSignalFlags.NONE,
    (_c,_s,_p,_i,_n,args) => {changed = args.deepUnpack()[0] === 'forwarded';});
subject.emit('Changed','forwarded');
await pause(30);check(changed,'DBus signal forwarding');bus.signal_unsubscribe(signalId);impl.unexport();
print('DBus methods, async dispatch, mapped properties and signals: PASS');

const portal = new Clipboard();
try {
    await pause(80);
    check((await call('org.zenos.ZenLink.Clipboard','/org/zenos/ZenLink/Clipboard','org.zenos.ZenLink.Clipboard','GetText')).deepUnpack()[0] === 'fixture text','clipboard text');
    await call('org.zenos.ZenLink.Clipboard','/org/zenos/ZenLink/Clipboard','org.zenos.ZenLink.Clipboard','SetText',new GLib.Variant('(s)',['written text']));
    for (let i=0;i<100 && !GLib.file_test(GLib.getenv('ZENLINK_TEST_CLIPBOARD'), GLib.FileTest.EXISTS);i++) await pause(10);
    const [, bytes] = GLib.file_get_contents(GLib.getenv('ZENLINK_TEST_CLIPBOARD'));
    check(new TextDecoder().decode(bytes) === 'written text','clipboard set');
} finally {portal.destroy();}
print('Standalone clipboard portal construction, private DBus roundtrip and destroy: PASS');
