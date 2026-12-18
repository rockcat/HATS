# syntax=docker/dockerfile:1

# Ordered so an edit to the source reruns only the compile, which takes
# seconds. Both installs depend on package*.json alone, so they are reused
# until a dependency changes. (Pruning dev dependencies after the compile
# instead re-resolved and audited the whole tree on every edit: three of the
# build's four minutes.)
#
# The runner has no native addons. The ones that needed Cairo, Mesa, SDL and a
# compiler belong to packages/avatar-camera, which is not part of this image.
# Its only system packages are fonts, for MCP servers that draw text.

# ─── Stage 0: the manifests npm installs from ────────────────────────────────
#
# The root's, and each workspace package's: npm ci stops if a workspace it
# lists is missing. Manifests only, so editing a package's source reinstalls
# nothing.
FROM scratch AS manifests
COPY package*.json /
COPY packages/auth/package.json        /packages/auth/
COPY packages/clients/package.json     /packages/clients/
COPY packages/contracts/package.json   /packages/contracts/
COPY packages/core/package.json        /packages/core/
COPY packages/service-kit/package.json /packages/service-kit/
COPY packages/speech-core/package.json /packages/speech-core/


# ─── Stage 1: production dependencies ────────────────────────────────────────
FROM node:24-slim AS prod-deps
WORKDIR /build
COPY --from=manifests / ./
# The cache mount keeps npm's downloads between builds.
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund


# ─── Stage 2: builder ────────────────────────────────────────────────────────
FROM node:24-slim AS builder
WORKDIR /build

# Every dependency, for the compiler. Electron is a dev dependency of the
# desktop app, not of the runner: skip its 100MB download.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY --from=manifests / ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# Source files. packages/ holds the shared contracts and service clients the
# server imports, so it is part of the compilation unit.
COPY server/tsconfig.json ./server/tsconfig.json
COPY server/src/          ./server/src/
COPY packages/            ./packages/
COPY apps/web/            ./apps/web/
# The runner manager and its launcher page run from this image too, so they
# move projects with the runner's own code.
COPY apps/runner-manager/ ./apps/runner-manager/
COPY scripts/             ./scripts/

# Compile TypeScript → server/dist/. The image runs the compiled code, and
# built-in MCP servers use it too once server/dist exists.
RUN npm run build


# ─── Google Keyword Planner MCP server ───────────────────────────────────────
#
# A single Go binary. Built here from its source at a pinned release, checked
# against the commit that release names, rather than downloaded ready-made.
FROM golang:1.26-bookworm AS keyword-planner
ARG KWP_TAG=v0.2.0
ARG KWP_COMMIT=f4a42e40b1e8c5ef4360f373eb8ab9d4cb9c904e
RUN git clone --depth 1 --branch "$KWP_TAG" https://github.com/ncosentino/google-keyword-planner-mcp /src  && test "$(git -C /src rev-parse HEAD)" = "$KWP_COMMIT"
WORKDIR /src/go
RUN --mount=type=cache,target=/root/go/pkg/mod CGO_ENABLED=0 go build -trimpath -o /kwp-mcp .


# ─── The CRM ────────────────────────────────────────────────────────────────
#
# Its own repository, at a fixed commit: change CRM_COMMIT to update it. The
# runner starts one per project over stdio, with the project's own crm.db.
FROM node:24-slim AS agent-crm
ARG CRM_COMMIT=f5cecc224d2bd0dd9b9204cb6787acb16f90f0a8
WORKDIR /opt/agent-crm
ADD https://github.com/rockcat/agent-crm.git#${CRM_COMMIT} ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund
# Node runs the .ts files as they are, so stdio.ts must import mcp.ts, not
# the mcp.js only a compiler would make. Harmless once fixed upstream.
RUN sed -i 's#"./mcp.js"#"./mcp.ts"#' src/stdio.ts && grep -q '"./mcp.ts"' src/stdio.ts


# ─── Stage 3: runner ─────────────────────────────────────────────────────────
FROM node:24-slim AS runner
WORKDIR /app

# Production dependencies only, from their own stage, so this layer is reused
# until a dependency changes. three, which the dashboard's browser loads from
# /nm/, is not one: the runner fetches it from the Agent Template Library.
COPY --from=prod-deps /build/node_modules ./node_modules
COPY --from=builder /build/server/dist  ./server/dist
COPY --from=builder /build/scripts      ./scripts
# tsc emits only .js, but the compiled code finds these assets relative to its
# own location — dist mirrors the repo, so they must sit beside it in dist:
#   contracts/src/validate.ts → ../schemas, contracts/src/openapi.ts → ../openapi
#   api-server.ts (static UI) → apps/web
COPY --from=builder /build/packages/contracts/schemas ./server/dist/packages/contracts/schemas
COPY --from=builder /build/packages/contracts/openapi ./server/dist/packages/contracts/openapi
COPY --from=builder /build/apps/web     ./server/dist/apps/web
#   runner manager (the launcher page) → apps/runner-manager/public
COPY --from=builder /build/apps/runner-manager/public ./server/dist/apps/runner-manager/public
COPY package.json ./

# uv, for the catalogue's Python MCP servers (uvx). Only the two binaries go
# in the image; uv downloads a Python and each server's packages the first
# time one starts, into /app/uv (a volume in docker-compose.yml), so setups
# that use no Python server pay nothing beyond these.
COPY --from=ghcr.io/astral-sh/uv:0.9.5 /uv /uvx /usr/local/bin/

# The Google Keyword Planner server, built above. The catalogue runs it as kwp-mcp.
COPY --from=keyword-planner /kwp-mcp /usr/local/bin/kwp-mcp

# The CRM, built above. The catalogue runs /opt/agent-crm/src/stdio.ts.
COPY --from=agent-crm /opt/agent-crm /opt/agent-crm

# Fonts, for MCP servers that draw text into images — the Chart.js server's
# titles, labels and axes are empty boxes without them. And the system's
# certificate authorities, for servers that are not Node (which brings its
# own): the Keyword Planner cannot reach Google over TLS without them.
# node:slim has neither.
RUN apt-get update \
 && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# runtime_data/ is always mounted — never bake project data into the image.
# What the repository ships there (the MCP catalogue and model pricing — see
# .dockerignore; the avatars come with the services) is carried as defaults
# instead, and copied into the data
# directory on startup wherever it is missing: a new installation starts with
# them and an existing one keeps its own.
COPY runtime_data/ ./defaults/
VOLUME ["/app/runtime_data"]

# Speech, the Agent Library and the Project Server are separate services — see
# the *_URL settings in docker-compose.yml. The runner only talks to them, and
# falls back to local files when the library or project server is not there.
EXPOSE 4100
# The same image runs the runner manager, whose launcher compose publishes on 4100:
#   node server/dist/apps/runner-manager/src/main.js

# Headless: no terminal is attached, so no chat CLI — it would read EOF and exit.
#
# Everything that must outlive the container goes under the mounted data
# directory; anything else here is lost when it is recreated.
#   HATS_SETTINGS_FILE  what the Settings panel saves (it wrote /app/.env,
#                       which nothing reloaded — a setting lasted one run)
#   XDG_STATE_HOME      MCP servers' own state — email-mcp keeps scheduled
#   XDG_CACHE_HOME      sends and its mail cache there, under ~/.local/state
#                       and ~/.cache by default
ENV NODE_ENV=production \
    RUNTIME_DIR=/app/runtime_data \
    HATS_DEFAULTS_DIR=/app/defaults \
    HATS_HEADLESS=1 \
    HATS_SETTINGS_FILE=/app/runtime_data/config/settings.env \
    XDG_STATE_HOME=/app/runtime_data/state \
    XDG_CACHE_HOME=/app/runtime_data/cache \
    UV_CACHE_DIR=/app/uv/cache \
    UV_PYTHON_INSTALL_DIR=/app/uv/python \
    UV_TOOL_DIR=/app/uv/tools

# The compilation root is the repo (the server imports packages/), so the
# emitted entry point keeps its server/src/ path inside dist.
CMD ["node", "server/dist/server/src/team-runner.js"]
