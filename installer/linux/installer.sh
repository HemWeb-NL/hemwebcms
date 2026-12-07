#!/bin/bash
# HemWeb CMS @VERSION@ for Ubuntu (64-bit): the installer.
#
#   On a desktop: a window that asks the questions and installs (zenity; the password prompt is your system's own).
#   In a terminal or over SSH: the package's own questions, in the terminal.
#
#   bash HemWebCMS-@VERSION@-linux-x64.run                     the window, or the terminal without a desktop
#   bash HemWebCMS-@VERSION@-linux-x64.run --terminal          always in the terminal
#   sudo bash HemWebCMS-@VERSION@-linux-x64.run --domain www.example.com --email you@example.com --yes
#                                                              no questions (also --port, --mail, --https, --firewall,
#                                                              --lang; yes or no)
#   bash HemWebCMS-@VERSION@-linux-x64.run --extract DIR       only unpack the .deb (sudo apt install ./hemweb-cms_*.deb)
#   bash HemWebCMS-@VERSION@-linux-x64.run --uninstall         remove HemWeb CMS (a window on a desktop; in a terminal
#                                                              also --remove-data and --remove-mail)
set -euo pipefail
VERSION=@VERSION@
SKIP=@SKIP@

case "${LANG:-}" in nl*) NL=1 ;; *) NL=0 ;; esac
# texts with ë and … need a UTF-8 locale (zenity refuses them otherwise); every Ubuntu has C.UTF-8
case "$(locale charmap 2>/dev/null)" in UTF-8) ;; *) export LC_ALL=C.UTF-8 ;; esac
t() { if [ "$NL" = 1 ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }

TERMINAL=0 YES=0 EXTRACT='' UNINSTALL=0 RMDATA='' RMMAIL=''
DOMAIN='' EMAIL='' PORT='3000' MAIL='yes' HTTPS='yes' FIREWALL='yes' LANG_SITE='' GIVEN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --terminal) TERMINAL=1 ;;
    --yes|-y) YES=1 ;;
    --extract) EXTRACT=${2:-.}; shift ;;
    --uninstall) UNINSTALL=1 ;;
    --remove-data) RMDATA=--remove-data ;;
    --remove-mail) RMMAIL=--remove-mail ;;
    --domain) DOMAIN=${2:-}; GIVEN=1; shift ;;
    --email) EMAIL=${2:-}; GIVEN=1; shift ;;
    --port) PORT=${2:-}; GIVEN=1; shift ;;
    --mail) MAIL=${2:-}; GIVEN=1; shift ;;
    --https) HTTPS=${2:-}; GIVEN=1; shift ;;
    --firewall) FIREWALL=${2:-}; GIVEN=1; shift ;;
    --lang) LANG_SITE=${2:-}; GIVEN=1; shift ;;
    -h|--help) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$LANG_SITE" ] || { [ "$NL" = 1 ] && LANG_SITE=nl || LANG_SITE=en; }

# removing: the tray app's window on a desktop, else hemweb-cms-setup in the terminal
if [ "$UNINSTALL" = 1 ]; then
  if ! dpkg -s hemweb-cms >/dev/null 2>&1; then echo "$(t 'HemWeb CMS is not installed.' 'HemWeb CMS is niet geïnstalleerd.')"; exit 0; fi
  if [ "$TERMINAL" = 0 ] && [ -z "$RMDATA$RMMAIL" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && [ -x /usr/bin/hemweb-cms-tray ]; then exec /usr/bin/hemweb-cms-tray --uninstall; fi
  if [ "$(id -u)" -ne 0 ]; then exec sudo /usr/sbin/hemweb-cms-setup uninstall $RMDATA $RMMAIL $([ "$YES" = 1 ] && echo --yes); fi
  exec /usr/sbin/hemweb-cms-setup uninstall $RMDATA $RMMAIL $([ "$YES" = 1 ] && echo --yes)
fi

# unpack the package and the icon (they follow this script in the file)
WORK=$(mktemp -d /tmp/hemweb-cms-install.XXXXXX)
chmod 755 "$WORK"   # apt reads the package as its own user
trap 'rm -rf "$WORK"' EXIT
tail -n +"$SKIP" "$0" | tar -xzf - -C "$WORK"
DEB=$(ls "$WORK"/hemweb-cms_*.deb)
chmod 644 "$DEB"
if [ -n "$EXTRACT" ]; then mkdir -p "$EXTRACT"; cp "$DEB" "$EXTRACT"/; echo "$EXTRACT/$(basename "$DEB")"; exit 0; fi

if [ "$(uname -m)" != x86_64 ] || ! command -v apt-get >/dev/null; then
  echo "$(t 'HemWeb CMS needs a 64-bit Ubuntu (or Debian) system.' 'HemWeb CMS heeft een 64-bit Ubuntu (of Debian) nodig.')" >&2; exit 1
fi

yn() { case "${1,,}" in 1|y|yes|true|on|j|ja) echo true ;; *) echo false ;; esac; }
preseed() {
  cat <<EOF
hemweb-cms hemweb-cms/domain string $DOMAIN
hemweb-cms hemweb-cms/email string $EMAIL
hemweb-cms hemweb-cms/port string $PORT
hemweb-cms hemweb-cms/https boolean $(yn "$HTTPS")
hemweb-cms hemweb-cms/mail boolean $(yn "$MAIL")
hemweb-cms hemweb-cms/firewall boolean $(yn "$FIREWALL")
hemweb-cms hemweb-cms/language select $LANG_SITE
EOF
}

# the installation as root: the answers (if any) for the package, then apt with the package and what it needs
cat > "$WORK/root-install.sh" <<'EOF'
#!/bin/bash
set -e
work=$(dirname "$0")
if [ -f "$work/preseed" ]; then debconf-set-selections < "$work/preseed"; export DEBIAN_FRONTEND=noninteractive; fi
apt-get update -q || true
apt-get install -y -q "$(ls "$work"/hemweb-cms_*.deb)"
EOF
chmod 755 "$WORK/root-install.sh"

admin_url() { if [ -x /usr/lib/hemweb-cms/admin-url ]; then /usr/lib/hemweb-cms/admin-url; else echo "http://localhost:$PORT/admin/"; fi; }

# ---------------------------------------------------------------- the window
gui() {
  local title="HemWeb CMS $VERSION" out choice
  zenity --info --title="$title" --width=460 \
    --text="$(t "<b>Welcome to HemWeb CMS $VERSION</b>\n\nThis installs HemWeb CMS on this computer: the website and webshop system, its own Node.js, a service that starts with the computer and, if you like, HTTPS and a mail server for your domain.\n\nYou need your password to install." "<b>Welkom bij HemWeb CMS $VERSION</b>\n\nDit installeert HemWeb CMS op deze computer: het website- en webshopsysteem, een eigen Node.js, een service die met de computer start en desgewenst HTTPS en een mailserver voor je domein.\n\nJe hebt je wachtwoord nodig om te installeren.")" --ok-label="$(t 'Next' 'Volgende')" || exit 1

  out=$(zenity --forms --title="$title" --width=520 \
    --text="$(t "Website settings. Leave the domain empty to try it on this computer." "Instellingen van de website. Laat het domein leeg om het op deze computer te proberen.")" \
    --add-entry="$(t 'Domain name (e.g. www.example.com)' 'Domeinnaam (bv. www.voorbeeld.nl)')" \
    --add-entry="$(t 'Your email address' 'Je e-mailadres')" \
    --add-entry="$(t 'Port without HTTPS (3000)' 'Poort zonder HTTPS (3000)')" \
    --separator='|' --ok-label="$(t 'Next' 'Volgende')") || exit 1
  IFS='|' read -r DOMAIN EMAIL PORT <<< "$out"
  PORT=${PORT:-3000}
  MAIL=no HTTPS=no FIREWALL=no
  choice=$(zenity --list --checklist --title="$title" --width=720 --height=380 \
    --text="$(t "What to install with it$( [ -z "$DOMAIN" ] && printf ' (without a domain only the firewall applies)'). With HTTPS you accept the Let's Encrypt Subscriber Agreement." "Wat er mee geïnstalleerd wordt$( [ -z "$DOMAIN" ] && printf ' (zonder domein geldt alleen de firewall)'). Met HTTPS ga je akkoord met de Let's Encrypt Subscriber Agreement.")" \
    --column='' --column=id --column="$(t 'Option' 'Onderdeel')" --hide-column=2 --separator=' ' \
    TRUE https "$(t "HTTPS with Let's Encrypt (ports 80 and 443)" "HTTPS met Let's Encrypt (poort 80 en 443)")" \
    TRUE mail "$(t 'A mail server for the domain (Postfix, Dovecot, DKIM)' 'Een mailserver voor het domein (Postfix, Dovecot, DKIM)')" \
    TRUE firewall "$(t 'Open the ports in the firewall (ufw; SSH stays open)' 'De poorten openzetten in de firewall (ufw; SSH blijft open)')" \
    --ok-label="$(t 'Install' 'Installeren')") || exit 1
  case " $choice " in *' https '*) HTTPS=yes ;; esac
  case " $choice " in *' mail '*) MAIL=yes ;; esac
  case " $choice " in *' firewall '*) FIREWALL=yes ;; esac
  preseed > "$WORK/preseed"

  # pkexec asks for the password in a window of the system's own
  local log="$WORK/install.log" ok=0
  ( pkexec "$WORK/root-install.sh" > "$log" 2>&1 && echo ok > "$WORK/result" ) &
  local pid=$!
  ( while kill -0 "$pid" 2>/dev/null; do tail -n 1 "$log" 2>/dev/null | cut -c1-90 | sed 's/^/# /'; sleep 1; done; echo 100 ) |
    zenity --progress --pulsate --auto-close --no-cancel --title="$title" --width=520 \
      --text="$(t 'Installing HemWeb CMS…' 'HemWeb CMS wordt geïnstalleerd…')" || true
  wait "$pid" || true
  [ -f "$WORK/result" ] && ok=1
  if [ "$ok" = 1 ]; then
    local url; url=$(admin_url)
    if zenity --question --title="$title" --width=480 \
      --text="$(t "<b>HemWeb CMS is installed.</b>\n\nIt runs as the service <tt>hemweb-cms</tt>. Open $url to create your account.$( [ "$MAIL" = yes ] && [ -n "$DOMAIN" ] && printf '\n\nThe mail server is installed in the background in a few minutes; the DNS records are then in /var/lib/hemweb-cms/dns-records.txt.')" "<b>HemWeb CMS is geïnstalleerd.</b>\n\nHet draait als de service <tt>hemweb-cms</tt>. Open $url om je account aan te maken.$( [ "$MAIL" = yes ] && [ -n "$DOMAIN" ] && printf '\n\nDe mailserver wordt over een paar minuten op de achtergrond geïnstalleerd; de DNS-records staan dan in /var/lib/hemweb-cms/dns-records.txt.')")" \
      --ok-label="$(t 'Open HemWeb CMS' 'HemWeb CMS openen')" --cancel-label="$(t 'Close' 'Sluiten')"; then
      xdg-open "$url" >/dev/null 2>&1 &
    fi
    # the tray icon, for this session (later it starts with every sign-in)
    [ -x /usr/bin/hemweb-cms-tray ] && (setsid /usr/bin/hemweb-cms-tray >/dev/null 2>&1 &)
  else
    zenity --text-info --title="$(t 'The installation did not finish' 'De installatie is niet gelukt')" --width=760 --height=480 --filename="$log" || true
    exit 1
  fi
}

# ---------------------------------------------------------------- the terminal
terminal() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "$(t 'HemWeb CMS is installed as root: sudo asks for your password.' 'HemWeb CMS wordt als root geïnstalleerd: sudo vraagt om je wachtwoord.')"
    [ "$GIVEN" = 1 ] || [ "$YES" = 1 ] && preseed > "$WORK/preseed"
    chmod 644 "$WORK"/preseed 2>/dev/null || true
    sudo "$WORK/root-install.sh"
  else
    [ "$GIVEN" = 1 ] || [ "$YES" = 1 ] && preseed > "$WORK/preseed"
    "$WORK/root-install.sh"
  fi
  echo
  /usr/sbin/hemweb-cms-setup status 2>/dev/null || true
  echo "$(t "Open $(admin_url) to create your account." "Open $(admin_url) om je account aan te maken.")"
}

if [ "$TERMINAL" = 0 ] && [ "$GIVEN" = 0 ] && [ "$YES" = 0 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v zenity >/dev/null && command -v pkexec >/dev/null; then
  gui
else
  terminal
fi
exit 0
# the package follows (tar.gz)
