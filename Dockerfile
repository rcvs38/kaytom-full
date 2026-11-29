# Railway: build context = repo root. Yalnızca Tomkay rölesi paketlenir.
FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    DB_FILE=/data/data.json

COPY server/tomkay/package.json server/tomkay/package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /data

COPY server/tomkay/server.js server/tomkay/env.js server/tomkay/fcm.js ./

VOLUME /data
EXPOSE 8080
CMD ["node", "server.js"]
