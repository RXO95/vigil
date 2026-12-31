FROM node:24-alpine
# npm is not needed at runtime. Removing it removes most of the packages
# that image scanners complain about.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY package.json ./
COPY src ./src
ARG VERSION=dev
ENV NODE_ENV=production VERSION=$VERSION
# A numeric user lets Kubernetes verify runAsNonRoot.
USER 1000
EXPOSE 8080 9090
CMD ["node", "src/main.js"]
