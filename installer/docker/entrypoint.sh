#!/bin/sh
# HemWeb XMS in Docker: writes the site's .env on the first start, makes the mailboxes the server itself uses, then
# starts the CMS. Runs as the user hemweb (uid 10001) in /site.
#
# Read on the first start only (afterwards the .env in /site is what counts; change it there and restart):
#   DOMAIN=www.example.com   the website's address (empty: only on this machine, http://localhost:PORT)
#   EMAIL=you@example.com    the owner: Let's Encrypt's expiry notices, the mail server's postmaster
#   HTTPS=on                 the CMS's own HTTPS with Let's Encrypt on ports 80 and 443 (needs DOMAIN pointing here
#                            and ACME_AGREE=1: you accept the Let's Encrypt Subscriber Agreement)
#   PORT=3000                the port without HTTPS
#   SITE_LANG=en | nl        the language of the example site and the admin
#   MAIL=on                  the mail server of install.sh's compose file (the service "mail")
#   MAIL_HOST=mail           its name on the compose network
set -eu
umask 027
ENVF=/site/.env
secret() { openssl rand -hex "$1"; }
password() { openssl rand -base64 30 | tr -dc 'A-Za-z0-9' | head -c 24; }
yes_() { case "$(printf '%s' "${1:-}" | tr 'A-Z' 'a-z')" in 1|on|yes|y|true|ja|j) return 0 ;; *) return 1 ;; esac; }

if [ ! -w /site ]; then
  echo "[hemweb-xms] /site is not writable for uid $(id -u): give the volume to uid 10001 (chown -R 10001:10001 <folder>)" >&2
  exit 1
fi

if [ ! -f "$ENVF" ]; then
  domain=$(printf '%s' "${DOMAIN:-}" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#[/:].*$##')
  if [ -n "$domain" ] && ! printf '%s' "$domain" | grep -Eq '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'; then
    echo "[hemweb-xms] Not a domain name, ignored: $domain" >&2; domain=''
  fi
  email=${EMAIL:-}
  if [ -n "$email" ] && ! printf '%s' "$email" | grep -Eq '^[^@ ]+@[^@ ]+\.[^@ ]+$'; then echo "[hemweb-xms] Not an email address, ignored: $email" >&2; email=''; fi
  port=${PORT:-3000}; case "$port" in ''|*[!0-9]*) port=3000 ;; esac
  base=${domain#www.}
  use_https=0; [ -n "$domain" ] && yes_ "${HTTPS:-}" && use_https=1
  use_mail=0; [ -n "$domain" ] && yes_ "${MAIL:-}" && use_mail=1
  case "${SITE_LANG:-}" in nl*) lang=nl ;; *) lang=en ;; esac
  if [ "$use_https" = 1 ]; then url="https://$domain"; elif [ -n "$domain" ]; then url="http://$domain:$port"; else url="http://localhost:$port"; fi
  {
    echo "# HemWeb XMS (Docker), written on the first start on $(date '+%Y-%m-%d %H:%M')."
    echo "# Change a setting here, then restart: docker compose restart xms (in the install folder)"
    echo "SITE_URL=$url"
    echo "SITE_LANG=$lang"
    echo "PORT=$port"
    echo "PASSWORD_PEPPER=$(secret 32)"
    echo "PASSWORD_SALT=$(secret 16)"
    echo "APP_SECRET=$(secret 32)"
    [ -n "$email" ] && echo "OWNER_EMAIL=$email"
    [ -n "$domain" ] && echo "SITE_DOMAIN=$base"
    if [ "$use_https" = 1 ]; then
      names=$domain
      if [ -n "${HTTPS_DOMAINS:-}" ]; then names=$HTTPS_DOMAINS; fi
      echo "HTTPS=on"; echo "HTTPS_PORT=443"; echo "HTTP_PORT=80"; echo "HTTPS_DOMAINS=$names"
      yes_ "${ACME_AGREE:-}" && echo "ACME_AGREE=1"
      [ -n "$email" ] && echo "ACME_EMAIL=$email"
    fi
    if [ "$use_mail" = 1 ]; then
      # the mail container takes mail from this one on port 25 without a login (its own network only)
      host=${MAIL_HOST:-mail}
      echo "SMTP_HOST=$host"; echo "SMTP_PORT=25"; echo "SMTP_SECURITY=none"
      echo "SMTP_USER=noreply@$base"; echo "SMTP_PASS=$(password)"; echo "MAIL_FROM=noreply@$base"
      echo "IMAP_HOST=$host"; echo "IMAP_PORT=143"; echo "MAILBOX_TOOL=/usr/local/lib/hemweb/mailbox.js"
    fi
  } > "$ENVF"
  chmod 600 "$ENVF"
  echo "[hemweb-xms] .env written for $url"
fi

# the address the CMS sends from: a mailbox on the mail server (again at every start: the mail server may be new)
envget() { sed -n "s/^$1=//p" "$ENVF" | tail -n 1; }
if [ -n "$(envget MAILBOX_TOOL)" ] && [ -d "${HEMWEB_MAILCONF:-/mailconf}" ]; then
  user=$(envget SMTP_USER); pass=$(envget SMTP_PASS)
  if [ -n "$user" ] && [ -n "$pass" ]; then
    printf '{"action":"add","address":"%s","password":"%s"}' "$user" "$pass" | SITE_DOMAIN=$(envget SITE_DOMAIN) node /usr/local/lib/hemweb/mailbox.js >/dev/null \
      || echo "[hemweb-xms] the mailbox $user could not be made yet (the mail server makes it as soon as it runs)" >&2
  fi
fi

cd /site
exec node /app/server.js
