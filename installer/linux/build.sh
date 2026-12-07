#!/bin/bash
# Builds the Ubuntu installers of HemWeb CMS (on Linux, x86-64, with Node.js 22+, npm and dpkg-deb):
#   installer/out/hemweb-cms_<version>_amd64.deb        sudo apt install ./hemweb-cms_<version>_amd64.deb
#   installer/out/HemWebCMS-<version>-linux-x64.run      bash HemWebCMS-<version>-linux-x64.run (window or terminal)
# Run from the repository: bash installer/linux/build.sh   (SKIP_CMS_BUILD=1 uses the dist/ that is there)
# Node.js for Linux (installer/payloads.json) is downloaded into installer/cache once and checked.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
CACHE=$REPO/installer/cache
OUT=$REPO/installer/out
STAGE=$OUT/linux-stage
mkdir -p "$CACHE" "$OUT"
VERSION=${VERSION:-$(node -p "require('$REPO/package.json').version")}
echo "HemWeb CMS $VERSION for Ubuntu"

# Node.js for Linux, checked against its SHA-256
read -r NODE_FILE NODE_URL NODE_SHA < <(node -p "const p=require('$REPO/installer/payloads.json').node.linux; [p.file,p.url,p.sha256].join(' ')")
[ -f "$CACHE/$NODE_FILE" ] || curl -fL --retry 3 -o "$CACHE/$NODE_FILE" "$NODE_URL"
echo "$NODE_SHA  $CACHE/$NODE_FILE" | sha256sum -c --quiet

# the CMS, minified and obfuscated (dist), with its production packages for Linux
[ "${SKIP_CMS_BUILD:-0}" = 1 ] || (cd "$REPO" && npm run build)
rm -rf "$STAGE"
PKG=$STAGE/pkg
mkdir -p "$PKG/opt/hemweb-cms" "$PKG/DEBIAN"
cp -a "$REPO/dist" "$PKG/opt/hemweb-cms/app"
rm -rf "$PKG/opt/hemweb-cms/app/node_modules"
cp "$REPO/package-lock.json" "$PKG/opt/hemweb-cms/app/"
(cd "$PKG/opt/hemweb-cms/app" && npm install --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --os=linux --cpu=x64)
mkdir -p "$PKG/opt/hemweb-cms/node"
tar -xJf "$CACHE/$NODE_FILE" -C "$PKG/opt/hemweb-cms/node" --strip-components=1 --no-same-owner
rm -rf "$PKG/opt/hemweb-cms/node/include" "$PKG/opt/hemweb-cms/node/share/doc"

# the setup, its tools, the services and the menu entry
install -D -m 755 "$HERE/hemweb-cms-setup" "$PKG/usr/sbin/hemweb-cms-setup"
install -D -m 644 "$HERE/mailbox.in" "$PKG/usr/lib/hemweb-cms/mailbox.in"
install -D -m 755 "$HERE/mailbox-run" "$PKG/usr/lib/hemweb-cms/mailbox-run"
install -D -m 755 "$HERE/admin-url" "$PKG/usr/lib/hemweb-cms/admin-url"
for u in "$HERE"/systemd/*; do install -D -m 644 "$u" "$PKG/usr/lib/systemd/system/$(basename "$u")"; done
install -D -m 644 "$HERE/hemweb-cms.desktop" "$PKG/usr/share/applications/hemweb-cms.desktop"
install -D -m 644 "$HERE/hemweb-cms.png" "$PKG/usr/share/icons/hicolor/256x256/apps/hemweb-cms.png"
install -D -m 644 "$HERE/hemweb-cms-stopped.png" "$PKG/usr/share/icons/hicolor/256x256/apps/hemweb-cms-stopped.png"
# the tray icon: the program, its menu entries, starting at sign-in, and the uninstall entry
install -D -m 755 "$HERE/tray.py" "$PKG/usr/lib/hemweb-cms/tray.py"
install -d "$PKG/usr/bin"; ln -s ../lib/hemweb-cms/tray.py "$PKG/usr/bin/hemweb-cms-tray"
install -D -m 644 "$HERE/hemweb-cms-tray.desktop" "$PKG/usr/share/applications/hemweb-cms-tray.desktop"
install -D -m 644 "$HERE/hemweb-cms-uninstall.desktop" "$PKG/usr/share/applications/hemweb-cms-uninstall.desktop"
install -D -m 644 "$HERE/hemweb-cms-tray-autostart.desktop" "$PKG/etc/xdg/autostart/hemweb-cms-tray.desktop"
install -d "$PKG/usr/share/doc/hemweb-cms"
cat > "$PKG/usr/share/doc/hemweb-cms/copyright" <<EOF
HemWeb CMS $VERSION, by HemWeb (https://hemweb.nl). The terms of your agreement with HemWeb apply to its use.

Included: Node.js $(node -p "require('$REPO/installer/payloads.json').node.version") (MIT licence, https://nodejs.org) in
/opt/hemweb-cms/node, and the CMS's npm packages under their own licences in /opt/hemweb-cms/app/node_modules.
The mail server (Postfix, Dovecot, OpenDKIM) comes from Ubuntu's own packages when you choose it.
EOF

# the package's own files
for f in templates config postinst prerm postrm; do install -m 755 "$HERE/debian/$f" "$PKG/DEBIAN/$f"; done
chmod 644 "$PKG/DEBIAN/templates"
SIZE=$(du -sk --exclude=DEBIAN "$PKG" | cut -f1)
sed -e "s/@VERSION@/$VERSION/" -e "s/@SIZE@/$SIZE/" "$HERE/debian/control.in" > "$PKG/DEBIAN/control"
DEB=$OUT/hemweb-cms_${VERSION}_amd64.deb
dpkg-deb --root-owner-group -Zxz --build "$PKG" "$DEB"

# the installer: the script with the package and the icon behind it
RUN=$OUT/HemWebCMS-${VERSION}-linux-x64.run
PAY=$STAGE/payload; mkdir -p "$PAY"
cp "$DEB" "$HERE/hemweb-cms.png" "$PAY/"
HEADER=$(sed "s/@VERSION@/$VERSION/g" "$HERE/installer.sh")
LINES=$(printf '%s\n' "$HEADER" | wc -l)
printf '%s\n' "$HEADER" | sed "s/^SKIP=@SKIP@$/SKIP=$((LINES + 1))/" > "$RUN"
tar -czf - -C "$PAY" . >> "$RUN"
chmod 755 "$RUN"

(cd "$OUT" && sha256sum "$(basename "$DEB")" "$(basename "$RUN")" > SHA256SUMS-linux.txt)
ls -la "$DEB" "$RUN"
echo "Done: $OUT"
