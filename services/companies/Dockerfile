FROM python:3.12-slim AS build
WORKDIR /build
COPY requirements.txt .
RUN --mount=type=secret,id=pip_ca,target=/run/secrets/ca.pem \
    if [ -s /run/secrets/ca.pem ]; then export PIP_CERT=/run/secrets/ca.pem; fi && pip install --no-cache-dir --prefix=/install -r requirements.txt

FROM python:3.12-slim
RUN useradd --create-home --uid 10001 --shell /bin/sh app
WORKDIR /app
COPY --from=build /install /usr/local
COPY --chown=app:app app ./app
COPY entrypoint.sh /entrypoint.sh
RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh
ENV PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    DATAPACK_TAG=datapack-v1 \
    DATAPACK_REPO=Cordeiro71/br-dados-site
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=10s --start-period=180s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=5)"
ENTRYPOINT ["/entrypoint.sh"]
