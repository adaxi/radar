# Build stage: compile TypeScript, then keep only production dependencies.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json tsconfig.web.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# Runtime stage (007 R1.1, NFR5).
FROM node:22-alpine
# Which build is running (007 R1.7): CI passes the commit and its time.
ARG RADAR_COMMIT=dev
ARG RADAR_BUILT_AT=
ENV RADAR_COMMIT=$RADAR_COMMIT \
    RADAR_BUILT_AT=$RADAR_BUILT_AT
ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=256 \
    RADAR_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY assets ./assets
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.RADAR_PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
