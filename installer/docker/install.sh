#!/bin/bash
# HemWeb XMS with Docker: installs, updates and removes the XMS and its mail server (docker compose) on a Linux server.
#
#   sudo bash install.sh                       questions in the terminal (English or Dutch, from LANG)
#   sudo bash install.sh --domain www.example.com --email you@example.com --https yes --agree-tos --mail yes --yes
#   sudo bash install.sh --update              the newest images (docker compose pull), the site keeps running on its data
#   sudo bash install.sh --status              what runs, the address, the DNS records for mail
#   sudo bash install.sh --uninstall           stops and removes the containers; the site's data stays in the folder
#   sudo bash install.sh --uninstall --remove-data   also deletes the folder (database, uploads, mail) and the images
#
# Other options: --dir /opt/hemweb-xms (where it lives), --port 3000 (without HTTPS), --lang en|nl (the site),
# --image cannoutusethisusername/hemwebxms, --tag <version> (default: this installer's version), --no-pull (use the
# images this Docker has), --install-docker (Ubuntu's docker.io and compose without asking).
# Everything lives in one folder: compose.yaml, xms.env (the answers), site/ (the XMS: .env, database, uploads,
# certificates), mail/ (mailboxes, DKIM key, queue) and mailconf/ (the accounts the XMS makes on the mail server).
set -euo pipefail
INSTALLER_VERSION=@VERSION@
case "$INSTALLER_VERSION" in @*) INSTALLER_VERSION=latest ;; esac
DIR=/opt/hemweb-xms
IMAGE=${IMAGE:-cannoutusethisusername/hemwebxms}
TAG=${TAG:-$INSTALLER_VERSION}
ACTION=install YES=0 PULL=1 INSTALL_DOCKER=0 REMOVE_DATA=0 GIVEN=0
DOMAIN='' EMAIL='' HTTPS='' AGREE=0 MAIL='' PORT='' SITE_LANG=''
case "${LANG:-}${LC_ALL:-}${LANGUAGE:-}" in *nl*) NL=1 ;; *) NL=0 ;; esac
t() { if [ "$NL" = 1 ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
say() { printf '%s\n' "$(t "$1" "$2")"; }
die() { printf '%s\n' "$(t "$1" "$2")" >&2; exit 1; }
yes_() { case "$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')" in 1|on|yes|y|true|ja|j) return 0 ;; *) return 1 ;; esac; }

while [ $# -gt 0 ]; do
  case "$1" in
    --update) ACTION=update ;;
    --status) ACTION=status ;;
    --uninstall) ACTION=uninstall ;;
    --remove-data) REMOVE_DATA=1 ;;
    --yes|-y) YES=1 ;;
    --no-pull) PULL=0 ;;
    --install-docker) INSTALL_DOCKER=1 ;;
    --dir) DIR=${2:?}; shift ;;
    --image) IMAGE=${2:?}; shift ;;
    --tag) TAG=${2:?}; shift ;;
    --domain) DOMAIN=${2:-}; GIVEN=1; shift ;;
    --email) EMAIL=${2:-}; GIVEN=1; shift ;;
    --https) HTTPS=${2:-}; GIVEN=1; shift ;;
    --agree-tos) AGREE=1 ;;
    --mail) MAIL=${2:-}; GIVEN=1; shift ;;
    --port) PORT=${2:-}; GIVEN=1; shift ;;
    --lang) SITE_LANG=${2:-}; shift ;;
    -h|--help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "Unknown option: $1 (see --help)" "Onbekende optie: $1 (zie --help)" ;;
  esac
  shift
done

[ "$(id -u)" -eq 0 ] || die "Run this as root: sudo bash $0 $*" "Start dit als root: sudo bash $0 $*"
COMPOSE=(docker compose --project-directory "$DIR" -f "$DIR/compose.yaml")

ask() {   # ask <variable> <question EN> <question NL> <default>
  local answer
  read -r -p "$(t "$2" "$3") [${4}]: " answer < /dev/tty || true
  printf -v "$1" '%s' "${answer:-$4}"
}

# ------------------------------------------------------------------ Docker
need_docker() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then return 0; fi
  command -v apt-get >/dev/null 2>&1 || die "Docker with docker compose is needed: https://docs.docker.com/engine/install/" \
    "Docker met docker compose is nodig: https://docs.docker.com/engine/install/"
  if [ "$INSTALL_DOCKER" = 0 ] && [ "$YES" = 0 ]; then
    local a; ask a "Docker is not installed. Install Ubuntu's docker.io and docker compose now? (yes/no)" \
      "Docker is niet geïnstalleerd. Ubuntu's docker.io en docker compose nu installeren? (ja/nee)" "$(t yes ja)"
    yes_ "$a" || die "Install Docker first: https://docs.docker.com/engine/install/" "Installeer eerst Docker: https://docs.docker.com/engine/install/"
  fi
  say "Installing Docker…" "Docker wordt geïnstalleerd…"
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker.io docker-compose-v2 || DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker.io docker-compose-plugin
  systemctl enable --now docker >/dev/null 2>&1 || true
  docker compose version >/dev/null 2>&1 || die "docker compose did not install" "docker compose is niet geïnstalleerd"
}

# ------------------------------------------------------------------ the answers
questions() {
  say "HemWeb XMS with Docker — a few questions (Enter keeps the suggestion)." "HemWeb XMS met Docker — een paar vragen (Enter neemt de suggestie)."
  ask DOMAIN "The website's domain name (empty: only on this server, http://localhost)" "De domeinnaam van de website (leeg: alleen op deze server, http://localhost)" ""
  ask EMAIL "Your email address (Let's Encrypt notices, mail to postmaster@)" "Je e-mailadres (meldingen van Let's Encrypt, mail aan postmaster@)" ""
  if [ -n "$DOMAIN" ]; then
    ask HTTPS "HTTPS with Let's Encrypt on ports 80 and 443? The domain must point to this server (yes/no)" "HTTPS met Let's Encrypt op poort 80 en 443? Het domein moet naar deze server wijzen (ja/nee)" "$(t yes ja)"
    if yes_ "$HTTPS"; then
      local a; ask a "Do you accept the Let's Encrypt Subscriber Agreement (https://letsencrypt.org/repository/)? (yes/no)" \
        "Ga je akkoord met de Let's Encrypt Subscriber Agreement (https://letsencrypt.org/repository/)? (ja/nee)" "$(t yes ja)"
      yes_ "$a" && AGREE=1 || { HTTPS=no; say "Without the agreement: no HTTPS." "Zonder akkoord: geen HTTPS."; }
    fi
    ask MAIL "A mail server for the domain (Postfix, Dovecot, DKIM; ports 25, 465, 587, 993)? (yes/no)" "Een mailserver voor het domein (Postfix, Dovecot, DKIM; poort 25, 465, 587, 993)? (ja/nee)" "$(t yes ja)"
  fi
  yes_ "${HTTPS:-no}" || ask PORT "The port of the website" "De poort van de website" "3000"
  ask SITE_LANG "The language of the site and the admin (en/nl)" "De taal van de site en de admin (en/nl)" "$(t en nl)"
}

check_answers() {
  DOMAIN=$(printf '%s' "$DOMAIN" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#[/:].*$##')
  if [ -n "$DOMAIN" ] && ! printf '%s' "$DOMAIN" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'; then
    die "Not a domain name: $DOMAIN" "Geen domeinnaam: $DOMAIN"
  fi
  if [ -n "$EMAIL" ] && ! printf '%s' "$EMAIL" | grep -Eq '^[^@ ]+@[^@ ]+\.[^@ ]+$'; then die "Not an email address: $EMAIL" "Geen e-mailadres: $EMAIL"; fi
  USE_HTTPS=0; [ -n "$DOMAIN" ] && yes_ "${HTTPS:-no}" && USE_HTTPS=1
  if [ "$USE_HTTPS" = 1 ] && [ "$AGREE" != 1 ]; then die "HTTPS needs --agree-tos (the Let's Encrypt Subscriber Agreement)" "HTTPS heeft --agree-tos nodig (de Let's Encrypt Subscriber Agreement)"; fi
  USE_MAIL=0; [ -n "$DOMAIN" ] && yes_ "${MAIL:-no}" && USE_MAIL=1
  [ "$USE_HTTPS" = 1 ] && PORT=''
  PORT=${PORT:-3000}; case "$PORT" in *[!0-9]*) die "Not a port: $PORT" "Geen poort: $PORT" ;; esac
  case "${SITE_LANG:-}" in nl*) SITE_LANG=nl ;; en*) SITE_LANG=en ;; *) SITE_LANG=$(t en nl) ;; esac
}

write_files() {
  mkdir -p "$DIR"
  # the XMS runs as uid 10001; its folder and the shared mail folder are its own
  install -d -m 750 "$DIR/site" "$DIR/site/data" "$DIR/site/data/https" "$DIR/site/data/https/acme"
  chown -R 10001:10001 "$DIR/site"
  [ "$USE_MAIL" = 1 ] && { install -d -m 750 -o 10001 -g 10001 "$DIR/mailconf"; install -d -m 755 "$DIR/mail" "$DIR/mail/vhosts" "$DIR/mail/state" "$DIR/mail/spool"; }
  local host=$DOMAIN
  umask 077
  cat > "$DIR/xms.env" <<EOF
# HemWeb XMS (Docker): the answers of install.sh, $(date '+%Y-%m-%d %H:%M'). The XMS reads them on its first start
# only and writes site/.env from them: change settings there afterwards (then: sudo bash install.sh --update).
DOMAIN=$DOMAIN
EMAIL=$EMAIL
HTTPS=$([ "$USE_HTTPS" = 1 ] && echo on || echo off)
ACME_AGREE=$([ "$USE_HTTPS" = 1 ] && echo 1 || echo 0)
PORT=$PORT
SITE_LANG=$SITE_LANG
MAIL=$([ "$USE_MAIL" = 1 ] && echo on || echo off)
MAIL_HOST=mail
MAIL_HOSTNAME=$host
XMS_HOST=xms
EOF
  umask 022
  {
    echo "# HemWeb XMS (Docker), written by install.sh $INSTALLER_VERSION on $(date '+%Y-%m-%d %H:%M')."
    echo "# Update: sudo bash install.sh --update    Logs: docker compose logs -f    (in $DIR)"
    echo "name: hemweb-xms"
    echo "services:"
    echo "  xms:"
    echo "    image: $IMAGE:$TAG"
    echo "    restart: unless-stopped"
    echo "    env_file: xms.env"
    echo "    # the CMS listens on 80 and 443 itself (Let's Encrypt), as the user hemweb"
    echo "    sysctls:"
    echo "      net.ipv4.ip_unprivileged_port_start: \"0\""
    echo "    ports:"
    if [ "$USE_HTTPS" = 1 ]; then echo "      - \"80:80\""; echo "      - \"443:443\""; else echo "      - \"$PORT:$PORT\""; fi
    echo "    volumes:"
    echo "      - ./site:/site"
    [ "$USE_MAIL" = 1 ] && echo "      - ./mailconf:/mailconf"
    if [ "$USE_MAIL" = 1 ]; then
      echo "  mail:"
      echo "    image: $IMAGE-mail:$TAG"
      echo "    restart: unless-stopped"
      echo "    hostname: $host"
      echo "    env_file: xms.env"
      echo "    ports:"
      for p in 25 465 587 993; do echo "      - \"$p:$p\""; done
      echo "    volumes:"
      echo "      - ./mail/vhosts:/var/mail"
      echo "      - ./mail/state:/var/lib/hemweb-mail"
      echo "      - ./mail/spool:/var/spool/postfix"
      echo "      - ./mailconf:/mailconf"
      echo "      - ./site/data/https/acme:/certs:ro"
    fi
  } > "$DIR/compose.yaml"
  # a copy of this installer in the folder, for --update and --uninstall later (not when it came through a pipe)
  if [ -f "$0" ] && head -n 1 "$0" | grep -q bash && grep -q 'HemWeb XMS with Docker' "$0"; then
    [ "$(readlink -f "$0")" = "$(readlink -f "$DIR/install.sh" 2>/dev/null || true)" ] || install -m 755 "$0" "$DIR/install.sh"
  fi
}

envget() { sed -n "s/^$1=//p" "$2" 2>/dev/null | tail -n 1; }
admin_url() {
  local f=$DIR/site/.env
  if [ "$(envget HTTPS "$f")" = on ]; then echo "https://$(envget HTTPS_DOMAINS "$f" | cut -d, -f1)/admin/"
  elif [ -f "$f" ]; then echo "$(envget SITE_URL "$f" | sed 's#/*$##')/admin/"
  else echo "http://localhost:${PORT:-3000}/admin/"; fi
}
wait_ready() {
  say "Waiting for HemWeb XMS to start…" "Wachten tot HemWeb XMS draait…"
  local i state
  for i in $(seq 1 90); do
    state=$(docker inspect -f '{{.State.Health.Status}}' "$("${COMPOSE[@]}" ps -q xms)" 2>/dev/null || echo starting)
    [ "$state" = healthy ] && return 0
    [ "$state" = unhealthy ] && break
    sleep 4
  done
  say "HemWeb XMS did not report healthy yet; its log:" "HemWeb XMS meldt zich nog niet gezond; het log:"
  "${COMPOSE[@]}" logs --tail 40 xms || true
  return 1
}
summary() {
  echo
  say "HemWeb XMS runs. Open $(admin_url) to create your account." "HemWeb XMS draait. Open $(admin_url) om je account aan te maken."
  if [ -f "$DIR/mailconf/dns-records.txt" ]; then echo; cat "$DIR/mailconf/dns-records.txt"; fi
  echo
  say "Folder: $DIR (back it up as a whole). Update: sudo bash $DIR/install.sh --update" "Map: $DIR (maak er in zijn geheel een back-up van). Bijwerken: sudo bash $DIR/install.sh --update"
}

# ------------------------------------------------------------------ the actions
case "$ACTION" in
  install)
    need_docker
    if [ -f "$DIR/compose.yaml" ]; then
      say "HemWeb XMS is installed in $DIR already: updating it (sudo bash install.sh --uninstall first for a new setup)." \
          "HemWeb XMS staat al in $DIR: het wordt bijgewerkt (eerst sudo bash install.sh --uninstall voor een nieuwe installatie)."
      ACTION=update
    else
      if [ "$GIVEN" = 0 ] && [ "$YES" = 0 ] && [ -r /dev/tty ]; then questions; fi
      check_answers
      write_files
      [ "$PULL" = 1 ] && "${COMPOSE[@]}" pull
      "${COMPOSE[@]}" up -d
      wait_ready || exit 1
      # the mail server writes its DNS records once it has started
      [ "$USE_MAIL" = 1 ] && for i in $(seq 1 30); do [ -f "$DIR/mailconf/dns-records.txt" ] && break; sleep 2; done
      summary
      exit 0
    fi ;;
esac
case "$ACTION" in
  update)
    [ -f "$DIR/compose.yaml" ] || die "HemWeb XMS is not installed in $DIR" "HemWeb XMS staat niet in $DIR"
    need_docker
    # this installer's version of the images, unless --tag says otherwise
    [ "$TAG" = latest ] || sed -i -E "s#^(    image: [^:]+):[^ ]+\$#\\1:$TAG#" "$DIR/compose.yaml"
    [ "$PULL" = 1 ] && "${COMPOSE[@]}" pull
    "${COMPOSE[@]}" up -d --remove-orphans
    wait_ready || exit 1
    say "Updated: $(grep -m1 -oE 'image: [^ ]+' "$DIR/compose.yaml" | cut -d' ' -f2)" "Bijgewerkt: $(grep -m1 -oE 'image: [^ ]+' "$DIR/compose.yaml" | cut -d' ' -f2)"
    docker image prune -f >/dev/null 2>&1 || true ;;
  status)
    [ -f "$DIR/compose.yaml" ] || die "HemWeb XMS is not installed in $DIR" "HemWeb XMS staat niet in $DIR"
    "${COMPOSE[@]}" ps
    summary ;;
  uninstall)
    [ -f "$DIR/compose.yaml" ] || die "HemWeb XMS is not installed in $DIR" "HemWeb XMS staat niet in $DIR"
    if [ "$REMOVE_DATA" = 1 ] && [ "$YES" = 0 ]; then
      a=''; ask a "Delete $DIR with the website's database, uploads and all mail? This can't be undone. Type DELETE" \
        "$DIR met de database, uploads en alle mail van de website verwijderen? Dit kan niet ongedaan worden gemaakt. Typ VERWIJDER" ""
      [ "$a" = DELETE ] || [ "$a" = VERWIJDER ] || die "Nothing removed." "Niets verwijderd."
    fi
    if [ "$REMOVE_DATA" = 1 ]; then
      "${COMPOSE[@]}" down --rmi all --remove-orphans || true
      rm -rf "$DIR"
      say "HemWeb XMS and its data are removed." "HemWeb XMS en de gegevens zijn verwijderd."
    else
      "${COMPOSE[@]}" down --remove-orphans
      say "HemWeb XMS is stopped and its containers removed. The data stays in $DIR (start again: sudo bash $DIR/install.sh --update)." \
          "HemWeb XMS is gestopt en de containers zijn verwijderd. De gegevens blijven in $DIR (weer starten: sudo bash $DIR/install.sh --update)."
    fi ;;
esac
