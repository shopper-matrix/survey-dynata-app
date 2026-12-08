#!/usr/bin/env bash
# Uploads survey pictures to a stack's media folder, served at https://<domain>/media/…
# Pictures are client content and never go into git (keep them under private/).
#
#   deploy/push-media.sh <local folder> <server> [stack dir]
#   deploy/push-media.sh private/media root@<server> /opt/survey-staging
#
# The folder's contents land in <stack dir>/media/ (e.g. private/media/rawbite/x.webp →
# /media/rawbite/x.webp). Existing files are replaced; nothing is deleted.
set -euo pipefail
src=${1:?local folder}
server=${2:?server, e.g. root@host}
stack=${3:-/opt/survey-staging}
ssh "$server" "mkdir -p '$stack/media'"
tar -C "$src" -cf - . | ssh "$server" "tar -C '$stack/media' -xf - && chmod -R a+rX '$stack/media'"
echo "Uploaded $src to $server:$stack/media"
