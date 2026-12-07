# WA Outreach server image (works on ARM servers like Oracle's free Ampere VM, and on x86).
FROM node:24-bookworm-slim

# Puppeteer's own Chrome has no Linux-ARM build, so use Debian's Chromium instead.
# tini reaps Chrome's child processes so a crashed Chrome can't leave zombies holding the session.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-core fonts-noto-color-emoji ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_DOWNLOAD=true \
    CHROME_PATH=/usr/bin/chromium \
    DATA_DIR=/data \
    HOST=0.0.0.0 \
    PORT=4000

WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
# The lock file is made on Windows; fall back to a fresh install if npm trips over platform-only packages.
RUN npm ci --no-audit --no-fund || (rm -rf node_modules && npm install --no-audit --no-fund)

COPY . .
RUN npm run build \
  && mkdir -p /data \
  && chown -R node:node /data /app

USER node
VOLUME /data
EXPOSE 4000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npm", "start"]
