FROM node:22-slim

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npm ci --omit=dev \
    && node ./node_modules/playwright/cli.js install --with-deps chromium

COPY . .

# Build from the exact deployed source rather than stale checked-in assets.
RUN npm ci --include=dev && npm run build:admin && npm run build:staff && npm prune --omit=dev

EXPOSE 3000

# Railway Pre-Deploy Command runs `node migrations/migrate.js` separately.
# Container startup runs only the application server.
CMD ["node", "server.js"]
