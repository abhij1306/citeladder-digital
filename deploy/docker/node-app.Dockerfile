ARG NODE_IMAGE

FROM ${NODE_IMAGE} AS build
ARG PACKAGE
ENV PNPM_HOME=/pnpm CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app
RUN corepack enable
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=extra_ca \
    NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca \
    pnpm install --frozen-lockfile --filter "${PACKAGE}..."
RUN pnpm --filter "${PACKAGE}..." run --if-present build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --prod --filter "${PACKAGE}..."

FROM ${NODE_IMAGE} AS runtime
ARG PACKAGE_DIR
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app /app
RUN install -d -o node -g node /data/competitor-assets
WORKDIR /app/${PACKAGE_DIR}
USER node
CMD ["node", "--run", "start"]
