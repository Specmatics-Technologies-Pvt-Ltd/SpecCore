# Production gateway. Build from this folder:
#   docker build --build-arg API_HOST=api.example.com --build-arg PLATFORM_HOST=platform.example.com \
#     --build-arg ORIGINS='"https://example.com","https://console.example.com"' -t gateway .
FROM kong:3.9
ARG API_HOST
ARG PLATFORM_HOST
ARG ORIGINS
USER root
COPY kong.production.yml /kong/kong.yml
RUN test -n "$API_HOST" && test -n "$PLATFORM_HOST" && test -n "$ORIGINS" \
 && sed -i -e "s|__API_HOST__|$API_HOST|" -e "s|__PLATFORM_HOST__|$PLATFORM_HOST|" -e "s|__ORIGINS__|$ORIGINS|" /kong/kong.yml \
 && ! grep -q "__" /kong/kong.yml
USER kong
ENV KONG_DATABASE=off \
    KONG_DECLARATIVE_CONFIG=/kong/kong.yml \
    KONG_PROXY_ACCESS_LOG=/dev/stdout \
    KONG_PROXY_ERROR_LOG=/dev/stderr \
    KONG_ADMIN_LISTEN=off \
    KONG_NGINX_HTTP_CLIENT_MAX_BODY_SIZE=55m \
    KONG_NGINX_HTTP_CLIENT_BODY_BUFFER_SIZE=55m \
    KONG_TRUSTED_IPS=0.0.0.0/0,::/0 \
    KONG_REAL_IP_HEADER=X-Forwarded-For \
    KONG_REAL_IP_RECURSIVE=on
EXPOSE 8000
