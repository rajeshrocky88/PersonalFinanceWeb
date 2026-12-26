FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

RUN npm run build

FROM node:22-alpine

WORKDIR /app

ARG VITE_GOOGLE_CLIENT_ID=""
ENV NODE_ENV=production \
    PORT=8080 \
    GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

COPY --from=builder /app/dist ./dist
COPY server ./server

USER 1000:1000

EXPOSE 8080

CMD ["node", "server/index.mjs"]
