ARG NODE_IMAGE

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /app
RUN corepack enable

FROM base AS manifests
COPY . .
RUN mkdir /manifests \
    && find . -name package.json -exec cp --parents -t /manifests {} + \
    && cp pnpm-lock.yaml pnpm-workspace.yaml /manifests

FROM base AS production-dependencies
ARG PACKAGE
COPY --from=manifests /manifests ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=extra_ca \
    NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca \
    pnpm install --frozen-lockfile --prod --filter "${PACKAGE}..."

FROM base AS console-build
COPY --from=manifests /manifests ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    --mount=type=secret,id=extra_ca \
    NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca \
    pnpm install --frozen-lockfile --filter "@citeladder/console..."
COPY . .
RUN pnpm --filter @citeladder/console build && rm -rf apps/console/.next/cache

FROM ${NODE_IMAGE} AS runtime
ARG PACKAGE_DIR
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
RUN install -d -o node -g node /data/competitor-assets
COPY --from=production-dependencies --chown=node:node /app /app
COPY --chown=node:node packages /app/packages
COPY --chown=node:node services /app/services
COPY --chown=node:node apps /app/apps
COPY --chown=node:node deploy/airbyte /app/deploy/airbyte
COPY --chown=node:node deploy/n8n /app/deploy/n8n
WORKDIR /app/${PACKAGE_DIR}
USER node

FROM runtime AS console
COPY --from=console-build --chown=node:node /app/apps/console/.next ./.next
CMD ["node", "--run", "start"]

FROM runtime AS service
CMD ["node", "src/main.ts"]
