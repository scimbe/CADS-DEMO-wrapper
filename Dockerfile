# Minimal wrapper container. The gallery + static-serving demos need only Node.
# Tool-backed demos additionally need real system tools -- confirmed by grepping each
# bundled manifests/*/run.sh, not guessed: python3 (newsletter, contractcheck,
# temporal-poc, podcast), ffmpeg + whisper-cli (podcast), exiftool + ImageMagick
# (phototools), graphviz/dot (diagram), poppler/pdftotext (contractcheck). None of this
# was installed before #10 bundled these demos in-repo, so every one of them failed at
# the run.sh step (install itself succeeded) -- caught live via `/api/start?demo=...`.
# piper isn't needed by anything currently bundled -- not added (don't install for a
# hypothetical future demo).
#
# whisper-cli / local speech-to-text is deliberately NOT installed here -- operator
# policy (2026-08-31): no locally-hosted Whisper on this host, STT goes through the
# channel to llm2 instead (same policy that decommissioned the standalone
# whisper-service). podcast's own demo design already serves a cached prior render by
# default (see server.mjs's invokeServeMedia -- full render is too slow for one click),
# so this doesn't block that path; a fresh podcast render would need the llm2 channel
# once that's wired up.
#
# Base is Debian trixie (Python 3.13): the newsletter bundle's requirements-lock pins numpy 2.5.2,
# which has no wheel for bookworm's Python 3.11 -- the venv build failed there.
#
# diagram no longer needs a browser: the LLM writes Graphviz DOT and `dot` renders it (lib/diagram.mjs).
# The newsletter PDF step needs Chrome/Chromium, which is deliberately not installed: the run skips the
# PDF and the page offers printing from the visitor's browser instead (lib/pdf.mjs).
# Base pinned by digest (node:22-trixie-slim); bump tag and digest together. `apt-get upgrade` picks
# up Debian security fixes published after the base image was cut.
FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298
RUN apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends \
      python3 python3-venv ffmpeg exiftool imagemagick graphviz poppler-utils fonts-dejavu-core \
      ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# npm's bundled dependencies (cross-spawn, brace-expansion, pacote, ...) carry fixes newer than the npm shipped
# in the base image. (npm 12.2.3 still bundles tar 7.5.22; the tar fix is only in tar 8, which npm does not use yet.)
RUN npm install -g npm@12.2.3 && npm cache clean --force
# temporal-poc needs the real Temporal CLI (server start-dev / workflow subcommands); its run.sh
# preflight refused without it. Pinned release, checksum from temporalio/cli v1.11.0 checksums.txt.
ADD --checksum=sha256:aa4f18975ef08c367052549568e06f94038a6c3755c4581fa1556f5eb62fa24f \
    https://github.com/temporalio/cli/releases/download/v1.11.0/temporal_cli_1.11.0_linux_amd64.tar.gz /tmp/temporal.tgz
RUN tar -xzf /tmp/temporal.tgz -C /usr/local/bin temporal && rm /tmp/temporal.tgz && temporal --version
# Python venvs for the two bundles that need pip packages, built ONCE here so a run does not run
# `pip install` (the newsletter spent most of its 35 s on that). server.mjs links work/runs/<run>/.venv
# to these. Package pins come from the bundles themselves.
WORKDIR /app
COPY manifests/newsletter/bundle.tar.gz /tmp/nl.tgz
COPY manifests/temporal-poc/bundle.tar.gz /tmp/tp.tgz
RUN set -e; mkdir -p /opt/venvs /tmp/nl /tmp/tp \
 && tar -xzf /tmp/nl.tgz -C /tmp/nl && tar -xzf /tmp/tp.tgz -C /tmp/tp \
 && python3 -m venv /opt/venvs/newsletter && /opt/venvs/newsletter/bin/pip install -q --no-cache-dir -r /tmp/nl/requirements-lock.txt \
 && python3 -m venv /opt/venvs/temporal-poc && /opt/venvs/temporal-poc/bin/pip install -q --no-cache-dir -r /tmp/tp/poc/requirements.txt \
 # The bundles' lock files are part of the signed manifests and stay as they are; raise the packages
 # with published security fixes (temporalio's bundled Rust core included) on top of them.
 && /opt/venvs/newsletter/bin/pip install -q --no-cache-dir --upgrade 'pillow>=13' 'certifi>=2026.10.18' 'urllib3>=2.8.0' \
 && /opt/venvs/temporal-poc/bin/pip install -q --no-cache-dir --upgrade 'certifi>=2026.10.18' 'temporalio>=1.36.1,<1.37' \
 && rm -rf /tmp/nl /tmp/tp /tmp/nl.tgz /tmp/tp.tgz
COPY . /app
# Big, not in git: speech models and ffmpeg core for /d/untertitel. They run in the visitor's browser, not
# here, so this does not touch the "no local Whisper on this host" policy above. See bin/vendor-untertitel.mjs.
ADD --checksum=sha256:422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898 \
    https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin /app/static/vendor/untertitel/ggml-base-q5_1.bin
ADD --checksum=sha256:818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7 \
    https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin /app/static/vendor/untertitel/ggml-tiny-q5_1.bin
ADD --checksum=sha256:9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7 \
    https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm /app/static/vendor/untertitel/ffmpeg-core.wasm
# Remotion source of the videos is not needed at runtime (.dockerignore is not applied to a piped tar context)
RUN rm -rf /app/motion
ENV PORT=8790
EXPOSE 8790
CMD ["node", "server.mjs"]
