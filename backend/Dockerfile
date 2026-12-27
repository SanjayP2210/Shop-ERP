# Two images, chosen with --target:
#   api      runs the application as the restricted database role
#   migrate  one-off migrations and seed as the schema owner
# Usage: docs/deployment/staging-runbook.md

FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS base
WORKDIR /app

FROM base AS build
# The schema engine of Prisma needs OpenSSL, and is downloaded for the version found here.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build

# Keeps the development dependencies: the Prisma CLI, and tsx for the seed.
FROM build AS migrate
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

FROM base AS api
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# Without scripts, which would only download Prisma engines that the application does not use.
# Never add --omit=optional: it removes the native library that hashes passwords.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/main.js"]
