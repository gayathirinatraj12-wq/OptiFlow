# Local/test seeder image. It runs the repository's deterministic fixture script once.
FROM node:22-alpine

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH

RUN corepack enable
WORKDIR /repo

COPY . .
RUN pnpm install --frozen-lockfile

USER node
CMD ["pnpm", "seed"]
