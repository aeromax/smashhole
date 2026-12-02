FROM node:24-alpine
WORKDIR /app
COPY apps/server/placeholder.mjs apps/server/
ENV PORT=3000
EXPOSE 3000
USER node
CMD ["node", "apps/server/placeholder.mjs"]
