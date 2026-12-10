# APEX Studio - works on Render, Railway, Fly.io, Koyeb, or any Docker host.
# The image contains everything the voice device needs: ffmpeg (turns speech and music into speaker audio),
# yt-dlp (finds the audio of a YouTube song) and espeak-ng (an offline backup voice).
FROM node:22-alpine
RUN apk add --no-cache ffmpeg python3 py3-pip espeak-ng ca-certificates \
 && pip install --no-cache-dir --break-system-packages -U yt-dlp \
 && ffmpeg -version | head -n1 && yt-dlp --version
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY server.js ./
COPY src ./src
COPY public ./public
# Data lives in /data so a persistent volume can be mounted there.
RUN mkdir -p /data && chown -R node:node /data /app
ENV APEX_DATA_DIR=/data
USER node
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT:-10000}/healthz || exit 1
CMD ["node", "server.js"]
