#!/bin/sh
set -eu
mkdir -p "${DATA_DIR:-/data}"
chown -R app:app "${DATA_DIR:-/data}" || true
exec su -s /bin/sh app -c "uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers ${WEB_CONCURRENCY:-1} --log-config app/uvicorn_log_config.json"
