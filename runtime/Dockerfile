FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node runtime ./runtime
RUN mkdir /data && chown node:node /data
USER node
ENV HST_BIND=0.0.0.0 HST_DATA_DIR=/data PORT=8988 TZ=Africa/Cairo
EXPOSE 8988
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 CMD node -e "fetch('http://127.0.0.1:8988/health',{signal:AbortSignal.timeout(3000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node","runtime/server.cjs"]
