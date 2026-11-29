# Render / VPS: build context = server/tomkay
FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    DB_FILE=/data/data.json

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /data

# server.js requires ./env and ./fcm — hepsi kopyalanmalı.
COPY server.js env.js fcm.js ./

VOLUME /data
EXPOSE 8080
CMD ["node", "server.js"]
