# The gateway, from this repository. docker build -t bridrail-fintech . && docker run -p 8080:8080 --env-file .env bridrail-fintech
FROM node:24-slim AS build
WORKDIR /src
COPY . .
RUN npm ci --ignore-scripts && npm run build && npm pack --ignore-scripts --pack-destination /tmp

FROM node:24-slim
COPY --from=build /tmp/bridrail-fintech-*.tgz /tmp/
RUN npm install --global --ignore-scripts --no-audit --no-fund /tmp/bridrail-fintech-*.tgz && rm /tmp/*.tgz && install -d -o node -g node -m 700 /state
USER node
ENV BRIDRAIL_STATE=/state
# Attempts, spending counters and the audit log. Without a volume they are lost with the container.
VOLUME /state
EXPOSE 8080
HEALTHCHECK CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bridrail-fintech", "serve", "--host", "0.0.0.0"]
