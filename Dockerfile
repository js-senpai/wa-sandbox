FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json LICENSE ./
COPY src ./src
COPY site ./site
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8787
ENTRYPOINT ["node","src/cli.mjs"]
CMD ["serve","--host","0.0.0.0","--port","8787","--db","/data/state.sqlite"]
