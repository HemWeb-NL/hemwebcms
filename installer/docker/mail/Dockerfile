# The mail server of HemWeb XMS in Docker: Postfix, Dovecot (IMAP, LMTP, login for mail apps) and OpenDKIM from
# Ubuntu 24.04, for one domain. Built by installer/docker/build.sh; set up by install.sh's compose file.
#
#   DOMAIN=www.example.com   the website (the mail domain is without www.: example.com)
#   EMAIL=you@example.com    postmaster@ and abuse@ are forwarded here
#   MAIL_HOSTNAME            the server's name in mail (default: DOMAIN); MX and the certificate use it
#
# Volumes: /var/mail (the mailboxes), /var/lib/hemweb-mail (DKIM key, TLS certificate, DNS records),
# /var/spool/postfix (the queue), /mailconf (shared with the XMS: the accounts it makes) and /certs (read-only: the
# XMS's Let's Encrypt folder, data/https/acme, whose certificate is used as soon as there is one).
FROM ubuntu:24.04
ARG VERSION=dev
RUN apt-get update -q \
 && echo "postfix postfix/main_mailer_type select Internet Site" | debconf-set-selections \
 && echo "postfix postfix/mailname string localhost" | debconf-set-selections \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends \
      postfix dovecot-core dovecot-imapd dovecot-lmtpd opendkim opendkim-tools \
      ca-certificates openssl inotify-tools iproute2 procps curl tini \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 5000 vmail && useradd --system --uid 5000 --gid vmail --home-dir /var/mail/vhosts --shell /usr/sbin/nologin vmail
COPY --chmod=755 start.sh watch.sh /usr/local/sbin/
ENV HEMWEB_IMAGE_VERSION=${VERSION}
LABEL org.opencontainers.image.title="HemWeb XMS mail" \
      org.opencontainers.image.description="Postfix, Dovecot and OpenDKIM for HemWeb XMS" \
      org.opencontainers.image.url="https://hemweb.nl" \
      org.opencontainers.image.source="https://github.com/HemWeb-NL/hemwebcms" \
      org.opencontainers.image.vendor="HemWeb"
VOLUME ["/var/mail", "/var/lib/hemweb-mail", "/var/spool/postfix"]
EXPOSE 25 465 587 993 143
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=5 CMD ["sh", "-c", "ss -ltn | grep -q ':25 ' && ss -ltn | grep -q ':143 ' && ss -ltn | grep -q '127.0.0.1:8891 '"]
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/sbin/start.sh"]
