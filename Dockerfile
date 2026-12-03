FROM node:22-alpine

WORKDIR /app

COPY package.json yarn.lock ./
RUN corepack enable && yarn install --frozen-lockfile --production

COPY server.js ./
COPY public ./public

ENV HOST=0.0.0.0
ENV PORT=8080
ENV RESULTS_DIR=/app/data

EXPOSE 8080

CMD ["node", "server.js"]
