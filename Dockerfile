# Read-only Pay Run demo: static page (web/) + MCP endpoint (/mcp). No keys, no write paths.
FROM public.ecr.aws/docker/library/node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY . .
USER node
EXPOSE 8080
CMD ["node", "server/index.mjs"]
