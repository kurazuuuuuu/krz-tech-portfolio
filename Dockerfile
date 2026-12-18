FROM nginx:alpine
COPY dist /usr/share/nginx/html
COPY dist-artifacts /usr/share/nginx/artifacts
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY dist-artifacts/redirects.map /etc/nginx/conf.d/redirects.map

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
