#!/usr/bin/env bash
# Forward local 127.0.0.1:8091, :8092, :8093 -> remote G4 Colab VM :8091, :8092, :8093
# with SSH keepalive (-o ServerAliveInterval=20 -o ServerAliveCountMax=6) and ControlMaster multiplexing.
set -euo pipefail

KEY="./_live_gpu/id_ed25519"
COLAB="$HOME/.local/bin/colab"
SOCK="/tmp/colab_vlive_trio_mux.sock"
rm -f "$SOCK"

exec ssh -N \
  -M -S "$SOCK" \
  -L 8091:127.0.0.1:8091 \
  -L 8092:127.0.0.1:8092 \
  -L 8093:127.0.0.1:8093 \
  -i "$KEY" \
  -o StrictHostKeyChecking=no \
  -o UserKnownHostsFile=/dev/null \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=20 \
  -o ServerAliveCountMax=6 \
  -o TCPKeepAlive=yes \
  -o "ProxyCommand=$COLAB ssh --proxy-mode -i $KEY -s vlive" \
  root@colab-runtime
