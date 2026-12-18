FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ \
    python3 \
    && ln -sf /usr/bin/python3 /usr/bin/python \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1001 codetrace

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && chown -R codetrace:codetrace /app

USER codetrace
ENV HOST=0.0.0.0
ENV PORT=3001
EXPOSE 3001
CMD ["npm", "start"]
