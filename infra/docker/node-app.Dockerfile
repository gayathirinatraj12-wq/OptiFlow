# Builds a Node service from the pnpm monorepo (used for apps/api and apps/worker).
# Workspace packages are bundled by tsup; third-party runtime deps come from `pnpm deploy --prod`.
ARG NODE_VERSION=22-alpine

FROM node:${NODE_VERSION} AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
ARG APP_NAME
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter "${APP_NAME}..." run --if-present build
RUN pnpm --filter "${APP_NAME}" deploy --prod /out

FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]
