# One image for every Spot service. SERVICE selects the process at start:
# web | worker | mock | seed | reset (see scripts/start.sh).

FROM node:26-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
RUN npm run build

FROM node:26-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    SERVICE=web
COPY --from=build /app ./
# tsx and the TypeScript sources stay in the image: worker, mock, scripts and
# migrations run from source. Railway injects PORT.
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "const p=process.env.SERVICE||'web';if(p==='worker'||p==='seed'||p==='reset')process.exit(0);const u=p==='mock'?'http://127.0.0.1:'+(process.env.MOCK_ADS_PORT||process.env.PORT||4100)+'/health':'http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health';fetch(u).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "scripts/start.sh"]
