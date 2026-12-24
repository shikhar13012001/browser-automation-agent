# docker build -t provebug .
# docker run --rm provebug                                                the demo, no key needed
# docker run --rm -e OPENAI_API_KEY -v "$PWD/qa-report:/app/qa-report" provebug npm run qa -- <url> "<journey>"
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund
CMD ["npm", "run", "demo"]
