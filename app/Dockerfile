FROM node:25-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV SOURCE_ROOT=/opt/riichi-platform-source
ENV DB_PATH=/var/lib/riichi-platform/app.sqlite

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY migrations ./migrations

RUN mkdir -p /var/lib/riichi-platform \
  && chown -R node:node /var/lib/riichi-platform /app

USER node

EXPOSE 3000

CMD ["node", "src/server.js"]
