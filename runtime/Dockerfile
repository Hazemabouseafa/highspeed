FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node runtime ./runtime
RUN mkdir /data && chown node:node /data
USER node
ENV HST_BIND=0.0.0.0 HST_DATA_DIR=/data PORT=8988 TZ=Africa/Cairo
EXPOSE 8988
CMD ["node","runtime/server.cjs"]
