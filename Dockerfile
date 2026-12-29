FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

RUN mkdir -p /app/data && chmod -R 777 /app/data

ENV PORT=7860
ENV TZ=Asia/Jakarta

EXPOSE 7860

CMD ["npm", "start"]
