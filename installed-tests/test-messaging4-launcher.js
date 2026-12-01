// SPDX-License-Identifier: GPL-3.0-or-later
// Exercise the installed GTK4 wrapper on a private bus with a synthetic phone.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {fixture, ID} from './fixtures/messaging4.js';
globalThis._ = text => text;
const phone = fixture();
const loop = new GLib.MainLoop(null, false);
const delay = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { resolve(); return GLib.SOURCE_REMOVE; }));
const binary = GLib.getenv('ZENLINK_MESSAGING_EXEC');
let failure, process, visible = 0;
const getState = phone.bridge.GetState.bind(phone.bridge);
phone.bridge.GetState = () => { visible = GLib.get_monotonic_time(); return getState(); };
const launch = () => {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    // The package must supply its own typelibs and compiled settings schemas.
    for (const name of ['GI_TYPELIB_PATH', 'GSETTINGS_SCHEMA_DIR', 'LD_LIBRARY_PATH']) launcher.unsetenv(name);
    return launcher.spawnv([binary, '--device', ID]);
};
(async () => {
    try {
        const start = GLib.get_monotonic_time();
        process = launch();
        while (!visible && GLib.get_monotonic_time() - start < 5000000) await delay(10);
        if (!visible) throw new Error('Packaged messaging window did not connect');
        const elapsed = (visible - start) / 1000;
        if (elapsed >= 400) throw new Error(`Packaged startup exceeded 400ms: ${elapsed}`);
        const second = launch();
        await new Promise((resolve, reject) => second.wait_check_async(null, (p, result) => {
            try { p.wait_check_finish(result); resolve(); } catch (e) { reject(e); }
        }));
        print(`Packaged GTK4 launcher: presented and connected in ${elapsed.toFixed(1)}ms; repeated launch reused running application`);
    } catch (e) { failure = e; }
    finally { process?.force_exit(); phone.destroy(); loop.quit(); }
})();
loop.run();
if (failure) throw failure;
