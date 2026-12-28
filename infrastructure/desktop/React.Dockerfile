FROM node:26.8.1-slim@sha256:c0753125a3789977aefe869cbebccf70e3cfd7ea84ca48547458f02e4f1d7146 AS build
WORKDIR /web
COPY apps/web/package.json apps/web/pnpm-lock.yaml ./
RUN npm install --global pnpm@12.6.0 && pnpm install --frozen-lockfile
COPY apps/web/ .
COPY docs/api/contracts.d.ts /docs/api/contracts.d.ts
COPY packages/reader-contracts.json packages/reader-example.xlsx /packages/
COPY tests/fixtures/d07-1-inventory.xml tests/fixtures/d08-1-e07.jsonl /tests/fixtures/
RUN pnpm build

FROM nginx:alpine@sha256:25a0ee122bb000ec1286aa01f6dd34c8e01fb1a2c730e723398c513093cdc2c8
COPY infrastructure/desktop/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /web/dist/ /usr/share/nginx/html/
USER nginx
ENTRYPOINT ["nginx", "-g", "daemon off;"]
