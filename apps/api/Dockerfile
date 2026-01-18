FROM node:20-bookworm-slim

# python is required because we run the legacy python collectors.
# Debian bookworm enables PEP 668 (externally-managed-environment), which
# blocks "pip install" into the system interpreter. We install collector deps
# into an in-image virtualenv instead.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip python3-venv \
  && rm -rf /var/lib/apt/lists/*

# virtualenv for python collectors
ENV VIRTUAL_ENV=/opt/venv
RUN python3 -m venv "$VIRTUAL_ENV" \
  && "$VIRTUAL_ENV/bin/pip" install --no-cache-dir --upgrade pip setuptools wheel
ENV PATH="$VIRTUAL_ENV/bin:$PATH"

WORKDIR /app

COPY package.json ./
RUN npm install

# python deps (collectors)
COPY collectors/requirements.txt ./collectors/requirements.txt
RUN pip install --no-cache-dir -r collectors/requirements.txt

# collector scripts are executed at runtime by the Node API (e.g. /app/collectors/scripts/naver_news_minmax_collector.py)
# They must be present inside the image.
COPY collectors/scripts ./collectors/scripts

# prisma schema + generate client
COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

EXPOSE 8080

# apply migrations then start
CMD ["bash", "-lc", "npm run db:deploy && node dist/index.js"]
