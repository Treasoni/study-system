FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app

FROM base AS manifests
COPY apps/package.json \
    apps/package-lock.json ./apps/
COPY apps/web/package.json ./apps/web/
COPY apps/server/package.json ./apps/server/
COPY apps/desktop/package.json ./apps/desktop/

FROM manifests AS web
RUN npm --prefix apps ci --ignore-scripts --no-audit --no-fund
COPY apps/tsconfig.json ./apps/
COPY apps/web/index.html ./apps/web/
COPY apps/shared/references.ts ./apps/shared/
COPY apps/web/src/Activity.tsx \
    apps/web/src/Connections.tsx \
    apps/web/src/EditDiff.tsx \
    apps/web/src/EditOptions.tsx \
    apps/web/src/EditPreview.tsx \
    apps/web/src/Editing.tsx \
    apps/web/src/Library.tsx \
    apps/web/src/Management.tsx \
    apps/web/src/ManagementForm.tsx \
    apps/web/src/ManagementPreview.tsx \
    apps/web/src/Markdown.tsx \
    apps/web/src/Onboarding.tsx \
    apps/web/src/Preferences.tsx \
    apps/web/src/Research.tsx \
    apps/web/src/ResearchForm.tsx \
    apps/web/src/Server.tsx \
    apps/web/src/StartWriting.tsx \
    apps/web/src/Tasks.tsx \
    apps/web/src/Writing.tsx \
    apps/web/src/WritingDraft.tsx \
    apps/web/src/WritingReview.tsx \
    apps/web/src/client.ts \
    apps/web/src/edit-diff.ts \
    apps/web/src/editing.css \
    apps/web/src/main.tsx \
    apps/web/src/management.css \
    apps/web/src/markdown.css \
    apps/web/src/onboarding.css \
    apps/web/src/preferences.css \
    apps/web/src/render.ts \
    apps/web/src/research.css \
    apps/web/src/server.css \
    apps/web/src/style.css \
    apps/web/src/writing.css ./apps/web/src/
COPY packages/contracts/activity.ts \
    packages/contracts/editing.ts \
    packages/contracts/index.ts \
    packages/contracts/management.ts \
    packages/contracts/preferences.ts \
    packages/contracts/research.ts \
    packages/contracts/session.ts \
    packages/contracts/writing.ts ./packages/contracts/
RUN cd apps && node_modules/.bin/vite build web

FROM manifests AS dependencies
RUN npm --prefix apps ci --ignore-scripts --omit=dev --no-audit --no-fund --workspace @study-system/server

FROM base AS runtime
RUN install -d -o node -g node -m 0700 /data /backup
COPY --from=dependencies /app/apps/node_modules ./apps/node_modules
COPY --from=dependencies /app/apps/package.json ./apps/package.json
COPY --from=dependencies /app/apps/server/package.json ./apps/server/package.json
COPY --from=web /app/apps/web/dist ./apps/web/dist
COPY --from=web /app/apps/shared ./apps/shared
COPY --from=web /app/packages/contracts ./packages/contracts
COPY LICENSE ./
COPY apps/desktop/data-copy.mjs ./apps/desktop/
COPY apps/server/access.ts \
    apps/server/app.ts \
    apps/server/catalog.ts \
    apps/server/composition.ts \
    apps/server/connections.ts \
    apps/server/database.ts \
    apps/server/edit-advice.ts \
    apps/server/edit-engine.ts \
    apps/server/editing.ts \
    apps/server/grounding.ts \
    apps/server/importing.ts \
    apps/server/jobs.ts \
    apps/server/management.ts \
    apps/server/materials.ts \
    apps/server/merging.ts \
    apps/server/owner.ts \
    apps/server/pdf-worker.ts \
    apps/server/preferences.ts \
    apps/server/providers.ts \
    apps/server/research-api.ts \
    apps/server/research.ts \
    apps/server/self-host.ts \
    apps/server/transport.ts \
    apps/server/writing.ts ./apps/server/
COPY apps/worker/worker.ts ./apps/worker/
COPY packages/package.json ./packages/
COPY packages/storage/libraries.ts \
    packages/storage/merging.ts ./packages/storage/
COPY src/markdown/references.mjs ./src/markdown/
COPY src/knowledge/links.mjs \
    src/knowledge/archive.mjs ./src/knowledge/
COPY src/migration/notes.mjs \
    src/migration/storage.mjs ./src/migration/
COPY src/publishing/atomic.mjs ./src/publishing/
USER node
ENV NODE_ENV=production
EXPOSE 4382
CMD ["node", "apps/server/self-host.ts"]
