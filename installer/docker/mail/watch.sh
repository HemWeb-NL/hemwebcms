#!/bin/bash
# Keeps the mail container in step with the XMS (started by start.sh):
#   sync    the accounts the XMS wrote into /mailconf → Dovecot's users and Postfix's list of mailboxes
#   cert    the XMS's Let's Encrypt certificate (/certs/live/<name>/) → the mail server's TLS certificate
#   trust   the XMS container's address (XMS_HOST) → who may send without a login and read IMAP without TLS
#   (none)  all of these now, then again on every change in /mailconf and at least every minute
set -uo pipefail
CONF=/mailconf
TLS=/var/lib/hemweb-mail/tls
TRUSTED=/etc/dovecot/conf.d/98-hemweb-trusted.conf
log() { echo "[hemweb-mail] $*"; }
running() { [ -n "$(pgrep -x "$1" 2>/dev/null)" ]; }

sync() {
  local changed=0
  if [ -f "$CONF/users" ] && ! cmp -s "$CONF/users" /etc/dovecot/users; then
    install -m 640 -o root -g dovecot "$CONF/users" /etc/dovecot/users.new && mv /etc/dovecot/users.new /etc/dovecot/users
    changed=1
  fi
  if [ -f "$CONF/vmailbox" ] && ! cmp -s "$CONF/vmailbox" /etc/postfix/vmailbox; then
    install -m 644 "$CONF/vmailbox" /etc/postfix/vmailbox && postmap /etc/postfix/vmailbox
    changed=1
  fi
  [ -f /etc/postfix/vmailbox.db ] || postmap /etc/postfix/vmailbox
  # (Dovecot reads its users file again when it changes; Postfix notices a new vmailbox.db by itself)
  [ "$changed" = 1 ] && log "accounts: $(cut -d: -f1 /etc/dovecot/users | tr '\n' ' ')"
  return 0
}

cert() {
  local live crt key
  live=$(ls -d /certs/live/*/ 2>/dev/null | head -n 1)
  [ -n "$live" ] || return 0
  crt="${live}fullchain.pem"; key="${live}privkey.pem"
  [ -f "$crt" ] && [ -f "$key" ] || return 0
  cmp -s "$crt" "$TLS/mail.crt" && return 0
  # only a certificate that matches its key
  [ "$(openssl x509 -noout -pubkey -in "$crt" 2>/dev/null | sha256sum)" = "$(openssl pkey -pubout -in "$key" 2>/dev/null | sha256sum)" ] || { log "the certificate in $live does not match its key: not used"; return 0; }
  install -m 644 "$crt" "$TLS/mail.crt"; install -m 600 "$key" "$TLS/mail.key"
  log "TLS: the certificate of $(basename "$live") from the XMS"
  running master && postfix reload >/dev/null 2>&1
  running dovecot && doveadm reload >/dev/null 2>&1
  return 0
}

trust() {
  local ips nets
  ips=$(getent ahostsv4 "${XMS_HOST:-xms}" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' | sed 's/ *$//')
  nets=$(for ip in $ips; do printf '%s/32 ' "$ip"; done | sed 's/ *$//')
  local want="127.0.0.0/8${nets:+ $nets}"
  if [ "$(postconf -h mynetworks)" != "$want" ]; then
    postconf -e "mynetworks = $want"
    running master && postfix reload >/dev/null 2>&1
    log "the XMS sends without a login from: ${nets:-(not running yet)}"
  fi
  local conf="login_trusted_networks = 127.0.0.0/8${nets:+ $nets}"
  if [ "$(cat "$TRUSTED" 2>/dev/null)" != "$conf" ]; then
    printf '%s\n' "$conf" > "$TRUSTED"
    running dovecot && doveadm reload >/dev/null 2>&1
  fi
  return 0
}

case "${1:-}" in
  sync) sync ;;
  cert) cert ;;
  trust) trust ;;
  *)
    while true; do
      sync; trust; cert
      # until something changes in /mailconf, or a minute passed (the XMS may have a new address, a new certificate)
      inotifywait -q -t 60 -e close_write,moved_to,create,delete "$CONF" >/dev/null 2>&1 || true
    done ;;
esac
