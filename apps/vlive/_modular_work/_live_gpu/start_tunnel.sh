#!/usr/bin/env bash
# Forward local 127.0.0.1:8091 and 127.0.0.1:8092 -> remote G4 Colab VM 127.0.0.1:8091 and :8092 over colab ssh --proxy-mode
set -euo pipefail

KEY="./_live_gpu/id_ed25519"
COLAB="$HOME/.local/bin/colab"

exec ssh -N \
  -L 8091:127.0.0.1:8091 \
  -L 8092:127.0.0.1:8092 \
  -i "$KEY" \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=20 \
  -o ServerAliveCountMax=6 \
  -o "ProxyCommand=$COLAB ssh --proxy-mode -i $KEY -s vlive" \
  root@colab-runtime
