FROM node:22-slim

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 3000

# Railway Pre-Deploy Command runs `node migrations/migrate.js` separately.
# Container startup runs only the application server.
CMD ["node", "server.js"]
