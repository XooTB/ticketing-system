FROM node:20-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY tsconfig.json ./
COPY src ./src
ENV NODE_ENV=production
EXPOSE 3000
# Migrations and the (only-if-empty) seed run on every start, then the server.
CMD ["sh", "-c", "npx tsx src/db/migrate.ts latest && npx tsx src/db/seed.ts && exec npx tsx src/server.ts"]
