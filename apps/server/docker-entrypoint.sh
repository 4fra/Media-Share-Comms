#!/bin/sh
set -eu

echo "[entrypoint] Running database migrations and idempotent seed..."
node dist/db/bootstrap.js

echo "[entrypoint] Starting Media-Share-Comms server..."
exec node dist/index.js
