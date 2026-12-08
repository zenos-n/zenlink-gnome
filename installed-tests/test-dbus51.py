#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Exercise DBus exports without the user's bus, clipboard, home or devices."""
from pathlib import Path
import os
import shutil
import subprocess
import sys
import tempfile

with tempfile.TemporaryDirectory(prefix="zenlink-dbus51-") as temporary:
    root = Path(temporary)
    for name in ("home", "bin", "config", "cache", "data", "state", "runtime"):
        (root / name).mkdir(mode=0o700)
    shell = shutil.which("sh") or "/bin/sh"
    paste = root / "bin/wl-paste"
    paste.write_text(f'#!{shell}\ncase "$1" in\n--list-types) printf "text/plain\\n";;\n-w) exit 0;;\n*) printf "fixture text";;\nesac\n')
    paste.chmod(0o700)
    copy = root / "bin/wl-copy"
    copy.write_text(f'#!{shell}\nprintf %s "$1" > "$ZENLINK_TEST_CLIPBOARD"\n')
    copy.chmod(0o700)
    environment = os.environ.copy()
    environment.update(
        HOME=str(root / "home"), XDG_CONFIG_HOME=str(root / "config"),
        XDG_CACHE_HOME=str(root / "cache"), XDG_DATA_HOME=str(root / "data"),
        XDG_STATE_HOME=str(root / "state"), XDG_RUNTIME_DIR=str(root / "runtime"),
        PATH=str(root / "bin") + ":" + os.environ["PATH"],
        GIO_USE_VFS="local", GSETTINGS_BACKEND="memory",
        ZENLINK_TEST_CLIPBOARD=str(root / "clipboard"),
    )
    bus = ["dbus-run-session"]
    if len(sys.argv) > 2:
        bus.append("--config-file=" + sys.argv[2])
    subprocess.run([sys.argv[1], "-m",
                    str(Path(__file__).with_name("test-sftp-known-hosts.js"))],
                   env=environment, check=True, timeout=10)
    subprocess.run([*bus, "--", sys.argv[1], "-m",
                    str(Path(__file__).with_suffix(".js"))], env=environment,
                   check=True, timeout=20)
