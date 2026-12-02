FROM node:24-bookworm AS build
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/client/package.json apps/client/package.json
COPY apps/server/package.json apps/server/package.json
COPY packages/damage/package.json packages/damage/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN corepack enable && pnpm install --frozen-lockfile

COPY apps ./apps
COPY packages ./packages
COPY content ./content
RUN pnpm build

FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends wget ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/packages ./packages
COPY --from=build /app/content ./content
COPY --from=build /app/apps/client/dist ./apps/client/dist
RUN install -d -o node -g node /app/data/cars

ENV NODE_ENV=production PORT=3000 CAR_CONTENT_DIR=/app/data/cars
EXPOSE 3000
WORKDIR /app/apps/server
USER node
CMD ["node", "--import", "tsx", "src/index.ts"]
