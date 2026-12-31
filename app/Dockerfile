FROM node:24-alpine
# Alpine often fixes a flaw before the Node image is rebuilt, so upgrade first.
# npm and yarn are not needed at runtime, and removing them leaves less to attack.
RUN apk upgrade --no-cache \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY package.json ./
COPY src ./src
ARG VERSION=dev
ENV NODE_ENV=production VERSION=$VERSION
# A numeric user lets Kubernetes verify runAsNonRoot.
USER 1000
EXPOSE 8080 9090
CMD ["node", "src/main.js"]
