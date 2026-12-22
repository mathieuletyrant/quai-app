# The demo home, and App Review's: the preview server (apps/cloud/test/preview.ts), the real Quai
# Cloud linked in memory to a fake Quai Home answering from the recorded fixtures, dates moved to
# today. No APNs key: no Live Activity, no notification. Nothing is kept: a restart starts over.
FROM --platform=$BUILDPLATFORM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /repo
# Node no longer ships corepack (since 25): it is installed at a pinned version, and gets pnpm from package.json.
# renovate: datasource=npm depName=corepack
ARG COREPACK_VERSION=0.37.0
RUN npm install --global corepack@${COREPACK_VERSION} && corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/api/package.json packages/api/
COPY packages/domain/package.json packages/domain/
COPY apps/cloud/package.json apps/cloud/
RUN pnpm install --frozen-lockfile --filter @quai/cloud...
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/cloud apps/cloud
RUN pnpm --filter @quai/cloud build:demo

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
WORKDIR /app
ENV NODE_ENV=production \
    QUAI_PORT=8787 \
    NODE_OPTIONS="--max-old-space-size=160 --max-semi-space-size=8"
COPY --from=build /repo/apps/cloud/dist/demo.js ./demo.js
# The demo fixtures (open movies, made-up series) are read next to the bundle, as `./fixtures/demo/...`.
COPY --from=build /repo/apps/cloud/test/fixtures/demo ./fixtures/demo
EXPOSE 8787
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "demo.js"]
