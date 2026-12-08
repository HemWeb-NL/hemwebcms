#!/bin/bash
# Builds the Docker images of HemWeb XMS (on Linux with Node.js 22+, npm and Docker with buildx):
#   <image>:<version>        the XMS (HemWeb CMS), Ubuntu 24.04 with Node.js from installer/payloads.json
#   <image>-mail:<version>   its mail server: Postfix, Dovecot and OpenDKIM from Ubuntu
# Run from the repository:  bash installer/docker/build.sh
#   IMAGE=cannoutusethisusername/hemwebxms   the name (default)
#   PLATFORMS=linux/amd64,linux/arm64        what to build for (default: this machine's platform only)
#   PUSH=1                                   push to the registry (docker login first); otherwise load into this Docker
#   SKIP_CMS_BUILD=1                         use the dist/ that is there
# The app and Node.js are prepared here, per platform (installer/out/docker-stage/<arch>), and copied into the image:
# the image build itself downloads nothing but Ubuntu's packages.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
CACHE=$REPO/installer/cache
STAGE=$REPO/installer/out/docker-stage
IMAGE=${IMAGE:-cannoutusethisusername/hemwebxms}
VERSION=${VERSION:-$(node -p "require('$REPO/package.json').version")}
HOST_ARCH=$(dpkg --print-architecture 2>/dev/null || uname -m)
case "$HOST_ARCH" in x86_64) HOST_ARCH=amd64 ;; aarch64) HOST_ARCH=arm64 ;; esac
PLATFORMS=${PLATFORMS:-linux/$HOST_ARCH}
echo "HemWeb XMS $VERSION for Docker ($PLATFORMS) as $IMAGE"
mkdir -p "$CACHE" "$STAGE"

# the CMS, minified and obfuscated (dist)
[ "${SKIP_CMS_BUILD:-0}" = 1 ] || (cd "$REPO" && npm run build)
[ -f "$REPO/dist/server.js" ] || { echo "No dist/: run npm run build first"; exit 1; }

for platform in ${PLATFORMS//,/ }; do
  arch=${platform#linux/}
  case "$arch" in amd64) key=linux; cpu=x64 ;; arm64) key=linux-arm64; cpu=arm64 ;; *) echo "Not supported: $platform"; exit 1 ;; esac
  # Node.js for this platform, checked against its SHA-256
  read -r NODE_FILE NODE_URL NODE_SHA < <(node -p "const p=require('$REPO/installer/payloads.json').node['$key']; [p.file,p.url,p.sha256].join(' ')")
  [ -f "$CACHE/$NODE_FILE" ] || curl -fL --retry 3 -o "$CACHE/$NODE_FILE" "$NODE_URL"
  echo "$NODE_SHA  $CACHE/$NODE_FILE" | sha256sum -c --quiet
  dir=$STAGE/$arch
  rm -rf "$dir"; mkdir -p "$dir/node"
  tar -xJf "$CACHE/$NODE_FILE" -C "$dir/node" --strip-components=1 --no-same-owner
  rm -rf "$dir/node/include" "$dir/node/share/doc" "$dir/node/share/man" "$dir/node/lib/node_modules/corepack" "$dir/node/bin/corepack"
  # the app with its production packages for this platform (sharp and esbuild have a build per platform)
  cp -a "$REPO/dist" "$dir/app"
  rm -rf "$dir/app/node_modules"
  cp "$REPO/package-lock.json" "$dir/app/"
  (cd "$dir/app" && npm install --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --os=linux --cpu="$cpu" --libc=glibc)
done

# the files the images take besides the app (the same for every platform)
cp "$HERE/Dockerfile" "$HERE/entrypoint.sh" "$HERE/healthcheck.js" "$HERE/mailbox.js" "$STAGE/"
rm -rf "$STAGE/mail"; cp -a "$HERE/mail" "$STAGE/mail"

LABELS=(--label "org.opencontainers.image.version=$VERSION" --label "org.opencontainers.image.revision=$(cd "$REPO" && git rev-parse HEAD 2>/dev/null || echo unknown)")
TAGS_XMS=(-t "$IMAGE:$VERSION") TAGS_MAIL=(-t "$IMAGE-mail:$VERSION")
if [ "${LATEST:-1}" = 1 ]; then TAGS_XMS+=(-t "$IMAGE:latest"); TAGS_MAIL+=(-t "$IMAGE-mail:latest"); fi
if [ "${PUSH:-0}" = 1 ]; then OUTPUT=(--push); else OUTPUT=(--load); fi
BUILD=(docker buildx build)
docker buildx version >/dev/null 2>&1 || BUILD=(docker build)   # (one platform, loaded here)
[ "${BUILD[1]}" = build ] && OUTPUT=()
[ "${BUILD[1]}" = buildx ] || [ "$PLATFORMS" = "linux/$HOST_ARCH" ] || { echo "Building for $PLATFORMS needs docker buildx"; exit 1; }
PULL=(--pull); [ "${NO_PULL:-0}" = 1 ] && PULL=(--pull=false)

"${BUILD[@]}" "${PULL[@]}" --platform "$PLATFORMS" --build-arg "VERSION=$VERSION" "${LABELS[@]}" "${TAGS_XMS[@]}" "${OUTPUT[@]}" -f "$STAGE/Dockerfile" "$STAGE"
"${BUILD[@]}" "${PULL[@]}" --platform "$PLATFORMS" --build-arg "VERSION=$VERSION" "${LABELS[@]}" "${TAGS_MAIL[@]}" "${OUTPUT[@]}" -f "$STAGE/mail/Dockerfile" "$STAGE/mail"
echo "Done: $IMAGE:$VERSION and $IMAGE-mail:$VERSION"
