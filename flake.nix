{
  description = "ZenLink GNOME extension and host media integration";
  inputs.nixpkgs.url = "https://channels.nixos.org/nixos-26.05/nixexprs.tar.zst";
  outputs = { self, nixpkgs, ... }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      package = import ./nix/package.nix { inherit pkgs; };
    in {
      packages.${system} = { default = package; extension = package; messages = package.messaging; };
      nixosModules.default = import ./nix/host.nix { zenlink = self; };
      devShells.${system}.default = pkgs.mkShell {
        inputsFrom = [ package ];
        buildInputs = [ pkgs.gtk4 pkgs.libadwaita ];
        shellHook = ''
          export XDG_DATA_DIRS="${pkgs.gtk4}/share/gsettings-schemas/${pkgs.gtk4.name}:${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:''${XDG_DATA_DIRS:-}"
        '';
        packages = with pkgs; [ zip python3 pulseaudio
          gst_all_1.gstreamer gst_all_1.gst-plugins-base
          gst_all_1.gst-plugins-good gst_all_1.gst-plugins-bad pipewire ];
      };
      checks.${system} = {
        messaging-ui = pkgs.runCommand "zenlink-messaging-ui" {
          nativeBuildInputs = with pkgs; [ gjs glib dbus gobject-introspection xvfb-run ];
          buildInputs = with pkgs; [ gtk4 libadwaita adwaita-icon-theme ];
        } ''
          export HOME="$TMPDIR/home" XDG_CONFIG_HOME="$TMPDIR/config" XDG_CACHE_HOME="$TMPDIR/cache"
          export XDG_DATA_HOME="$TMPDIR/data" XDG_STATE_HOME="$TMPDIR/state" XDG_RUNTIME_DIR="$TMPDIR/runtime"
          mkdir -m700 -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$XDG_RUNTIME_DIR"
          export GSETTINGS_BACKEND=memory GIO_USE_VFS=local GTK_A11Y=none GSK_RENDERER=cairo GDK_BACKEND=x11 G_DEBUG=fatal-criticals
          export XDG_DATA_DIRS="${pkgs.gtk4}/share/gsettings-schemas/${pkgs.gtk4.name}:${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.adwaita-icon-theme}/share"
          mkdir "$TMPDIR/schemas"
          cp ${self}/data/org.zenos.ZenLink.gschema.xml "$TMPDIR/schemas/"
          glib-compile-schemas "$TMPDIR/schemas"
          export GSETTINGS_SCHEMA_DIR="$TMPDIR/schemas"
          dbus-run-session --config-file=${pkgs.dbus}/share/dbus-1/session.conf -- gjs -m ${self}/installed-tests/test-messaging-bridge.js
          xvfb-run -a -s '-screen 0 1280x900x24' dbus-run-session --config-file=${pkgs.dbus}/share/dbus-1/session.conf -- gjs -m ${self}/installed-tests/test-messaging4-ui.js
          ZENLINK_UI_DARK=1 ZENLINK_UI_WIDTH=420 GDK_SCALE=2 xvfb-run -a -s '-screen 0 1920x1600x24' dbus-run-session --config-file=${pkgs.dbus}/share/dbus-1/session.conf -- gjs -m ${self}/installed-tests/test-messaging4-ui.js
          test -f ${package.messaging}/share/glib-2.0/schemas/gschemas.compiled
          ZENLINK_MESSAGING_EXEC=${package.messaging}/bin/zenlink-messages xvfb-run -a -s '-screen 0 1280x900x24' dbus-run-session --config-file=${pkgs.dbus}/share/dbus-1/session.conf -- gjs -m ${self}/installed-tests/test-messaging4-launcher.js
          touch "$out"
        '';

        workspace-units = pkgs.runCommand "zenlink-workspace-units" { nativeBuildInputs = [ pkgs.gjs ]; } ''
          gjs -m ${self}/installed-tests/test-workspace-units.js
          touch "$out"
        '';
        media-protocol = pkgs.runCommand "zenlink-media-protocol" {
          nativeBuildInputs = [ pkgs.gjs ];
        } ''
          gjs -m ${package.src}/installed-tests/test-media-video.js
          gjs -m ${package.src}/installed-tests/test-media.js
          gjs -m ${package.src}/installed-tests/test-media-window.js ${package.src}/src/service/plugins/media.js
          gjs -m ${package.src}/installed-tests/test-messaging.js
          touch "$out"
        '';
      };
    };
}
