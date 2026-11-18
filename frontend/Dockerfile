# ---- 1단계: 빌드 ----
FROM node:22-slim AS build
# 배포 경로. Vite 번들 경로와 nginx 경로가 모두 이 값 하나에서 나온다. '/'로 시작하고 '/'로 끝나야 함
ARG BASE_PATH=/container-1/
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN BASE_PATH="$BASE_PATH" npm run build

# ---- 2단계: 실행 ----
FROM nginxinc/nginx-unprivileged:stable-alpine
# ARG는 FROM마다 초기화되므로 실행 단계에서 다시 선언
ARG BASE_PATH=/container-1/

# nginx 설정을 빌드 시점에 생성한다.
# (이미지 기본 런타임 envsubst는 UID 10001에서 conf.d에 쓸 수 없어 조용히 건너뛴다)
COPY nginx/ /tmp/nginx-templates/
USER root
RUN set -eu; \
    APP_PREFIX="${BASE_PATH%/}"; \
    if [ -z "$APP_PREFIX" ]; then echo "BASE_PATH는 '/'가 아닌 팀 경로여야 함 (예: /container-1/)" >&2; exit 1; fi; \
    export APP_PREFIX; \
    mkdir -p /etc/nginx/kubot; \
    envsubst '${APP_PREFIX}' < /tmp/nginx-templates/common.conf.template  > /etc/nginx/kubot/common.conf; \
    envsubst '${APP_PREFIX}' < /tmp/nginx-templates/default.conf.template > /etc/nginx/conf.d/default.conf; \
    rm -rf /tmp/nginx-templates

# 빌드 결과를 팀 경로 폴더에 둔다: /container-1/assets/a.js → html/container-1/assets/a.js
COPY --from=build /app/dist /usr/share/nginx/html${BASE_PATH}

USER 10001
EXPOSE 8080 8081