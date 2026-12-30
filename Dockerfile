FROM docker.io/library/node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM docker.io/library/node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
# Cuts the sound and picture for cards.
RUN apk add --no-cache ffmpeg
COPY LICENSE ./
COPY --from=build /app/dist ./dist
RUN mkdir /data && chown 1000:1000 /data
ENV DATA_DIR=/data
VOLUME /data
USER 1000:1000
EXPOSE 8080
CMD ["node", "dist/server.js"]
