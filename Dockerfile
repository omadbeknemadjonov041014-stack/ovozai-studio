FROM node:22-bookworm-slim AS web
WORKDIR /app
COPY package.json .
RUN npm install --omit=dev

FROM python:3.11-slim-bookworm
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir piper-tts huggingface_hub soundfile
RUN python -c "from huggingface_hub import snapshot_download as d; d('repli-ai/lumo-uzbek-tts', local_dir='lumo', allow_patterns=['code/*','model/*','requirements.txt','LICENSE','NOTICE'])"
RUN pip install --no-cache-dir -r lumo/requirements.txt
RUN python -m piper.download_voices ru_RU-denis-medium ru_RU-dmitri-medium en_GB-alba-medium --data-dir voices
RUN ffmpeg -f lavfi -i color=c=0x8b5cf6:s=512x512 -frames:v 1 icon-512.png && ffmpeg -i icon-512.png -vf scale=192:192 icon-192.png
COPY --from=web /usr/local/bin/node /usr/local/bin/node
COPY --from=web /app/node_modules node_modules
COPY server.js tts.py package.json ./
ENV TTS_URL=http://127.0.0.1:8000 OMP_NUM_THREADS=1
CMD ["sh", "-c", "python tts.py & exec node server.js"]
