FROM node:24.15.0-bookworm-slim
WORKDIR /app
RUN install -d -o node -g node -m 0700 /data
COPY apps/phase0/server.mjs apps/phase0/library.mjs apps/phase0/model.mjs apps/phase0/sample.mjs ./apps/phase0/
COPY apps/phase0/web/app.js apps/phase0/web/index.html apps/phase0/web/style.css apps/phase0/web/route.svg ./apps/phase0/web/
COPY src/migration/storage.mjs ./src/migration/
COPY src/publishing/atomic.mjs ./src/publishing/
USER node
ENV STUDY_DATA_DIR=/data STUDY_HOST=0.0.0.0 STUDY_PORT=4380
EXPOSE 4380
CMD ["node", "apps/phase0/server.mjs"]
