FROM node:22-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN ffmpeg -f lavfi -i color=c=0xa855f7:s=512x512 -frames:v 1 icon-512.png && ffmpeg -i icon-512.png -vf scale=192:192 icon-192.png
COPY package.json .
RUN npm install --omit=dev
COPY server.js .
CMD ["node", "server.js"]
