{ pkgs }:
pkgs.stdenvNoCC.mkDerivation {
  pname = "zenlink-messages";
  version = "0.1.0";
  src = pkgs.lib.fileset.toSource {
    root = ../.;
    fileset = pkgs.lib.fileset.unions [
      ../src/messaging ../src/service/utils/messaging.js ../src/service/utils/uri.js
      ../data/org.zenos.ZenLink.gschema.xml ../data/org.zenos.ZenLink.Messages.desktop
      ../data/icons/org.zenos.ZenLink.svg
    ];
  };
  nativeBuildInputs = with pkgs; [ wrapGAppsHook4 glib gobject-introspection makeWrapper ];
  buildInputs = with pkgs; [ gjs gtk4 libadwaita gdk-pixbuf ];
  dontBuild = true;
  installPhase = ''
    mkdir -p "$out/share/zenlink" "$out/bin" "$out/share/glib-2.0/schemas"
    mkdir -p "$out/share/applications" "$out/share/icons/hicolor/scalable/apps"
    cp data/org.zenos.ZenLink.Messages.desktop "$out/share/applications/"
    cp data/icons/org.zenos.ZenLink.svg "$out/share/icons/hicolor/scalable/apps/"
    cp -R src "$out/share/zenlink/"
    cp data/org.zenos.ZenLink.gschema.xml "$out/share/glib-2.0/schemas/"
    glib-compile-schemas "$out/share/glib-2.0/schemas"
    makeWrapper ${pkgs.gjs}/bin/gjs "$out/bin/zenlink-messages" \
      --add-flags "-m $out/share/zenlink/src/messaging/main.js"
  '';
  meta = {
    description = "Compact Monogram-derived GTK4 messaging for ZenLink";
    license = pkgs.lib.licenses.gpl3Plus;
    platforms = pkgs.lib.platforms.linux;
    mainProgram = "zenlink-messages";
  };
}
