FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
COPY frontend/package.json ./frontend/
RUN npm install --workspace=frontend

COPY frontend ./frontend
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN npm --workspace=frontend run build

FROM nginx:1.27-alpine
COPY --from=builder /app/frontend/dist /usr/share/nginx/html
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
