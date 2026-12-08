# HemWeb XMS (HemWeb CMS) in Docker. Built by installer/docker/build.sh, which prepares the app (minified and
# obfuscated, with its production packages) and Node.js per platform in <arch>/; this file only adds Ubuntu's packages.
#
#   docker run -d -p 3000:3000 -v hemweb-site:/site cannoutusethisusername/hemwebxms
#
# The site lives in /site (its .env, the database, uploads and certificates in /site/data): keep it on a volume.
# On the first start without /site/.env the entrypoint writes one from DOMAIN, EMAIL, HTTPS, PORT, SITE_LANG and MAIL
# (see entrypoint.sh). installer/docker/install.sh sets it all up with the mail server (docker compose).
FROM ubuntu:24.04
ARG TARGETARCH
ARG VERSION=dev

# git and ssh: the website's own updates (a site that is a project of its own); openssl: the mailbox tool's password
# hashes; tini: signals and zombie processes
RUN apt-get update -q \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends ca-certificates git openssh-client openssl tini tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 10001 hemweb \
 && useradd --system --uid 10001 --gid hemweb --home-dir /site --shell /usr/sbin/nologin hemweb \
 && install -d -o hemweb -g hemweb -m 750 /site \
 && install -d -o hemweb -g hemweb -m 750 /mailconf \
 && install -d -m 755 /usr/local/lib/hemweb

COPY --chown=root:root ${TARGETARCH}/node /opt/node
COPY --chown=root:root ${TARGETARCH}/app /app
COPY --chown=root:root --chmod=755 entrypoint.sh /usr/local/bin/hemweb-xms
COPY --chown=root:root --chmod=644 healthcheck.js mailbox.js /usr/local/lib/hemweb/

# HEMWEB_PACKAGED=docker: the image brings the CMS and Node.js; a new image replaces them (System shows how)
# HEMWEB_SUPERVISED / HEMWEB_RESTART_EXIT_CODE: a restart from the admin exits with 75 and Docker starts it again
ENV PATH=/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    NODE_ENV=production \
    HEMWEB_ROOT=/site \
    HEMWEB_CODE_DIR=/app \
    HEMWEB_PACKAGED=docker \
    HEMWEB_SUPERVISED=1 \
    HEMWEB_RESTART_EXIT_CODE=75 \
    HEMWEB_MAILCONF=/mailconf \
    HEMWEB_IMAGE_VERSION=${VERSION}

LABEL org.opencontainers.image.title="HemWeb XMS" \
      org.opencontainers.image.description="HemWeb XMS (HemWeb CMS): website, shop, webmail and business software" \
      org.opencontainers.image.url="https://hemweb.nl" \
      org.opencontainers.image.source="https://github.com/HemWeb-NL/hemwebcms" \
      org.opencontainers.image.vendor="HemWeb"

USER hemweb
WORKDIR /site
VOLUME ["/site"]
# 3000 without HTTPS; 80 and 443 with HTTPS (Docker lets a container's user bind them)
EXPOSE 3000 80 443
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=5 CMD ["/opt/node/bin/node", "/usr/local/lib/hemweb/healthcheck.js"]
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/hemweb-xms"]
