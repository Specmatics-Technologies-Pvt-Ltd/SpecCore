# Build from this folder: docker build -t console .
FROM node:20-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY . .
# Addresses that pages rendered at build time may print. Run-time settings still win for the rest.
ARG SITE_URL
ARG PUBLIC_API_URL
ARG CONSOLE_URL
ARG PLATFORM_API_URL
ENV SITE_URL=$SITE_URL PUBLIC_API_URL=$PUBLIC_API_URL CONSOLE_URL=$CONSOLE_URL PLATFORM_API_URL=$PLATFORM_API_URL
RUN npx next build

FROM node:20-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app ./
USER node
EXPOSE 3230
CMD ["node_modules/.bin/next", "start", "-p", "3230"]
