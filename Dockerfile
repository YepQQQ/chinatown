FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4288
ENV DISABLE_TEST_MODE=1

COPY package*.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY shared ./shared
COPY public ./public

USER node

EXPOSE 4288

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e 'fetch("http://127.0.0.1:" + (process.env.PORT || 4288) + "/api/health").then(response => { if (!response.ok) process.exit(1); }).catch(() => process.exit(1))'

CMD ["node", "server/index.js"]
