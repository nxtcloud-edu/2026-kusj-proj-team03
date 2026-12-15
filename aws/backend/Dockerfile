# 로컬 docker compose용 Express 이미지(빌드 컨텍스트: 저장소 루트). 운영 EC2는 scripts/deploy-backend.ps1 로 배포한다.
FROM node:22-alpine AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/backend
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY backend/package.json ./
COPY database/migrations ./migrations
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
