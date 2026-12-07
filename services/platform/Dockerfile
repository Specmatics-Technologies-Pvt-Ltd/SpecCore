# SpecCore platform service. Build from the repository root:
#   docker build -f services/platform/Dockerfile -t speccore-platform .
FROM node:20-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY packages/core/package.json packages/core/
COPY services/platform/package.json services/platform/
# Dev dependencies are kept: the service runs its TypeScript directly through tsx.
RUN npm ci --include=dev --workspace @speccore/core --workspace @speccore/platform --include-workspace-root --no-audit --no-fund
COPY packages/core packages/core
COPY services/platform services/platform
USER node
ENV PLATFORM_PORT=8788
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PLATFORM_PORT||8788)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "services/platform/src/main.ts"]
