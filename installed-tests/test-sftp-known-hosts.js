// SPDX-License-Identifier: GPL-2.0-or-later
// Exercise the actual plugin method without loading accounts or invoking SSH.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const sourceFile = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('src/service/plugins/sftp.js');
const [, bytes] = sourceFile.load_contents(null);
const source = new TextDecoder().decode(bytes);
const body = source.match(/async _removeHostKey\(host\) \{([\s\S]*?)\n    }\n\n    \/\*/)[1];
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('host','GLib','Gio','Config','logError',body);
const check = (v, m) => {if (!v) throw Error(m);};
const privatePath = GLib.build_filenamev([GLib.get_user_config_dir(),'ssh','known_hosts']);
const legacyPath = GLib.build_filenamev([GLib.get_home_dir(),'.ssh','known_hosts']);
for (const path of [privatePath, legacyPath]) GLib.mkdir_with_parents(GLib.path_get_dirname(path),0o700);
let calls = [];
const errors = [];
const plugin = {_launcher: {spawnv(argv) {
    calls.push(argv);
    return {async communicate_utf8_async() {return [''];},get_exit_status() {return 0;}};
}}};
await run.call(plugin,'fixture.invalid',GLib,Gio,{SSHKEYGEN_PATH:'/fixture/ssh-keygen'},e=>errors.push(e));
check(calls.length === 0,'Missing known_hosts must not start ssh-keygen or create a file');
GLib.file_set_contents(legacyPath,'legacy fixture');
await run.call(plugin,'fixture.invalid',GLib,Gio,{SSHKEYGEN_PATH:'/fixture/ssh-keygen'},e=>errors.push(e));
check(calls.length === 26 && calls.every(c=>c[1]==='-f' && c[2]===legacyPath),'Legacy known_hosts fallback');
calls=[];
GLib.file_set_contents(privatePath,'private fixture');
await run.call(plugin,'fixture.invalid',GLib,Gio,{SSHKEYGEN_PATH:'/fixture/ssh-keygen'},e=>errors.push(e));
check(calls.length === 26 && calls.every(c=>c[1]==='-f' && c[2]===privatePath),'Private SSH path must take precedence');
check(calls[0][4] === '[fixture.invalid]:1739' && calls[25][4] === '[fixture.invalid]:1764','KDE Connect port range changed');
for (const [path, text] of [[privatePath,'private fixture'],[legacyPath,'legacy fixture']]) {
    check(new TextDecoder().decode(GLib.file_get_contents(path)[1])===text,'Fixture changed a host-key file');
    GLib.unlink(path);
}
check(errors.length===0,'Unexpected cleanup errors');
print('SFTP existing private/legacy known_hosts selection and absent-file cleanup: PASS');
