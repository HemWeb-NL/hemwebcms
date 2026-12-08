#!/bin/bash
# The mail server of HemWeb XMS in Docker (see the Dockerfile): configures Postfix, Dovecot and OpenDKIM for DOMAIN at
# every start (the settings come from the environment, the keys and mail from the volumes), then runs them. When one of
# them stops, the container stops, and Docker starts it again.
set -euo pipefail
STATE=/var/lib/hemweb-mail
CONF=/mailconf
TLS=$STATE/tls
log() { echo "[hemweb-mail] $*"; }

DOMAIN=$(printf '%s' "${DOMAIN:-}" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#[/:].*$##')
[ -n "$DOMAIN" ] || { log "DOMAIN is not set: the mail server needs the website's domain"; exit 1; }
D=${DOMAIN#www.}
HOST=${MAIL_HOSTNAME:-$DOMAIN}
ADMIN=${EMAIL:-}
mkdir -p "$STATE" "$TLS" "$CONF" /var/mail/vhosts
printf '%s\n' "$D" > "$CONF/domain"; chmod 644 "$CONF/domain"
echo "$HOST" > /etc/mailname

# The networks this container is on: OpenDKIM signs what comes from there. Sending without a login (port 25) and
# reading IMAP without TLS (143) is only for the XMS container itself (XMS_HOST, its address looked up by name;
# watch.sh keeps it current), never for the whole network: published ports can reach the container from the
# network's gateway (Docker's userland proxy, rootless Docker), and that must not make an open relay.
NETS=$(ip -4 route show scope link | awk '{print $1}' | grep -E '^[0-9.]+/[0-9]+$' | sort -u | tr '\n' ' ' | sed 's/ *$//')
log "mail for $D as $HOST; the XMS (${XMS_HOST:-xms}) sends without a login"

# TLS: the XMS's Let's Encrypt certificate when there is one (watch.sh keeps it up to date), else a self-signed one
if [ ! -f "$TLS/mail.crt" ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=$HOST" -keyout "$TLS/mail.key" -out "$TLS/mail.crt" 2>/dev/null
  chmod 600 "$TLS/mail.key"
fi
/usr/local/sbin/watch.sh cert || true

# DKIM: a key of this server's own (selector hemweb), kept in the volume; the public half goes in DNS
mkdir -p "$STATE/dkim/$D" /run/opendkim
[ -f "$STATE/dkim/$D/hemweb.private" ] || opendkim-genkey -b 2048 -d "$D" -s hemweb -D "$STATE/dkim/$D"
chown -R opendkim:opendkim "$STATE/dkim" /run/opendkim; chmod 700 "$STATE/dkim/$D"; chmod 600 "$STATE/dkim/$D/hemweb.private"
cat > /etc/opendkim.conf <<EOF
Syslog                  no
UMask                   007
Mode                    sv
Domain                  $D
Selector                hemweb
KeyFile                 $STATE/dkim/$D/hemweb.private
Canonicalization        relaxed/simple
SignatureAlgorithm      rsa-sha256
OversignHeaders         From
InternalHosts           127.0.0.1, ::1, localhost, ${NETS// /, }
Socket                  inet:8891@127.0.0.1
PidFile                 /run/opendkim/opendkim.pid
UserID                  opendkim
EOF

# Dovecot: virtual mailboxes; the accounts come from the XMS (/mailconf/users, copied by watch.sh)
install -d -o vmail -g vmail -m 770 "/var/mail/vhosts/$D"
chown vmail:vmail /var/mail/vhosts
touch /etc/dovecot/users; chown root:dovecot /etc/dovecot/users; chmod 640 /etc/dovecot/users
sed -i 's/^!include auth-system.conf.ext/#!include auth-system.conf.ext/' /etc/dovecot/conf.d/10-auth.conf
cat > /etc/dovecot/conf.d/99-hemweb.conf <<EOF
# HemWeb XMS (Docker): mail for $D
protocols = imap lmtp
listen = *
log_path = /dev/stderr
info_log_path = /dev/stdout
mail_location = maildir:/var/mail/vhosts/%d/%n/Maildir
mail_privileged_group = vmail
first_valid_uid = 100
auth_mechanisms = plain login
# the XMS's webmail signs in over the container network without TLS (port 143 is not published):
# login_trusted_networks is in 98-hemweb-trusted.conf (watch.sh trust)
!include_try 98-hemweb-trusted.conf
passdb {
  driver = passwd-file
  args = scheme=SHA512-CRYPT username_format=%u /etc/dovecot/users
}
userdb {
  driver = static
  args = uid=vmail gid=vmail home=/var/mail/vhosts/%d/%n
}
ssl = yes
ssl_cert = <$TLS/mail.crt
ssl_key = <$TLS/mail.key
ssl_min_protocol = TLSv1.2
service imap-login {
  inet_listener imap {
    port = 143
  }
  inet_listener imaps {
    port = 993
    ssl = yes
  }
}
service lmtp {
  unix_listener /var/spool/postfix/private/dovecot-lmtp {
    mode = 0600
    user = postfix
    group = postfix
  }
}
service auth {
  unix_listener /var/spool/postfix/private/auth {
    mode = 0660
    user = postfix
    group = postfix
  }
}
EOF

[ -f /etc/postfix/main.cf ] || cp /usr/share/postfix/main.cf.debian /etc/postfix/main.cf
# Postfix: the domain's mail to Dovecot; mail apps send on 587 (STARTTLS) and 465 (TLS) with their login; the XMS
# through port 25 from its own network without one; everything signed by OpenDKIM; logs on stdout
touch /etc/postfix/vmailbox /etc/postfix/virtual
postconf -e \
  "myhostname = $HOST" "mydomain = $D" "myorigin = $D" "mydestination = localhost" \
  "inet_interfaces = all" "inet_protocols = ipv4" "mynetworks = 127.0.0.0/8" \
  "virtual_mailbox_domains = $D" "virtual_mailbox_maps = hash:/etc/postfix/vmailbox" \
  "virtual_alias_maps = hash:/etc/postfix/virtual" "virtual_transport = lmtp:unix:private/dovecot-lmtp" \
  "smtpd_tls_cert_file = $TLS/mail.crt" "smtpd_tls_key_file = $TLS/mail.key" \
  "smtpd_tls_security_level = may" "smtp_tls_security_level = may" "smtpd_tls_auth_only = yes" \
  "smtpd_tls_mandatory_protocols = !SSLv2, !SSLv3, !TLSv1, !TLSv1.1" "smtpd_tls_protocols = !SSLv2, !SSLv3, !TLSv1, !TLSv1.1" \
  "smtpd_sasl_type = dovecot" "smtpd_sasl_path = private/auth" "smtpd_sasl_auth_enable = no" \
  "smtpd_relay_restrictions = permit_mynetworks, permit_sasl_authenticated, defer_unauth_destination" \
  "smtpd_recipient_restrictions = permit_mynetworks, permit_sasl_authenticated, reject_unauth_destination" \
  "smtpd_helo_required = yes" "disable_vrfy_command = yes" "message_size_limit = 52428800" \
  "smtpd_milters = inet:127.0.0.1:8891" "non_smtpd_milters = inet:127.0.0.1:8891" "milter_default_action = accept" \
  "maillog_file = /dev/stdout" "alias_maps =" "alias_database ="
# post-quantum key exchange for mail (TLS 1.3, ML-KEM-768 with X25519) when OpenSSL has it (3.5 and later)
if openssl list -kem-algorithms 2>/dev/null | grep -qi 'mlkem768'; then
  postconf -e "tls_eecdh_auto_curves = X25519MLKEM768 X25519 X448 prime256v1 secp521r1 secp384r1" || true
fi
# no chroot in a container (it would need copies of /etc files in the queue folder)
postconf -F '*/*/chroot = n'
postconf -M "submission/inet=submission inet n - n - - smtpd"
postconf -P "submission/inet/syslog_name=postfix/submission" "submission/inet/smtpd_tls_security_level=encrypt" \
  "submission/inet/smtpd_sasl_auth_enable=yes" "submission/inet/smtpd_client_restrictions=permit_sasl_authenticated,reject"
postconf -M "smtps/inet=smtps inet n - n - - smtpd"
postconf -P "smtps/inet/syslog_name=postfix/smtps" "smtps/inet/smtpd_tls_wrappermode=yes" \
  "smtps/inet/smtpd_sasl_auth_enable=yes" "smtps/inet/smtpd_client_restrictions=permit_sasl_authenticated,reject"
postconf -M "postlog/unix-dgram=postlog unix-dgram n - n - 1 postlogd"

# postmaster@ and abuse@ go to the owner (or to noreply@, the XMS's own mailbox)
{
  echo "postmaster@$D ${ADMIN:-noreply@$D}"
  echo "abuse@$D postmaster@$D"
} > /etc/postfix/virtual
postmap /etc/postfix/virtual
# the accounts the XMS made so far, and its address
/usr/local/sbin/watch.sh sync
/usr/local/sbin/watch.sh trust || true

# the DNS records to make at the domain's provider (also for install.sh and the XMS, in /mailconf)
ip=${PUBLIC_IP:-$(curl -s --max-time 10 https://api.ipify.org || true)}
pub=$(tr -d '\n\t' < "$STATE/dkim/$D/hemweb.txt" | sed -E 's/.*\( *"//; s/" *\).*//; s/" *"//g')
cat > "$STATE/dns-records.txt" <<EOF
DNS records for mail on $D (HemWeb XMS, $(date +%F)):

A     $HOST                ${ip:-<the public IPv4 address of this server>}
MX    $D                   10 $HOST
TXT   $D                   v=spf1 a mx ~all
TXT   hemweb._domainkey.$D   $pub
TXT   _dmarc.$D            v=DMARC1; p=quarantine; rua=mailto:postmaster@$D

Mail apps: IMAP and SMTP server $HOST (IMAP 993 TLS, SMTP 465 TLS or 587 STARTTLS).
Ask your hosting provider to set the reverse DNS (PTR) of the IP address to $HOST.
EOF
cp "$STATE/dns-records.txt" "$CONF/dns-records.txt"; chmod 644 "$CONF/dns-records.txt"

# the queue in its volume: the right owners after an image update
postfix set-permissions >/dev/null 2>&1 || true
postfix check || true

log "starting OpenDKIM, Dovecot and Postfix"
opendkim -f -x /etc/opendkim.conf &
dovecot -F &
/usr/local/sbin/watch.sh &
postfix start-fg &
# one of them stopped: stop all, so Docker starts the container again
wait -n
code=$?
log "a service stopped (exit $code): stopping"
postfix stop >/dev/null 2>&1 || true
kill $(jobs -p) 2>/dev/null || true
exit $(( code == 0 ? 1 : code ))
