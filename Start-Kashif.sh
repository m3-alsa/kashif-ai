#!/bin/sh
# Works with a local Engine + Compose plugin, including a rootless Unix socket.
set -eu
cd "$(dirname "$0")"
url=http://127.0.0.1:4180/login
fail() {
    echo "$1" >&2
    if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v zenity >/dev/null; then
        zenity --error --text="$1" || true
    fi
    exit 1
}
command -v docker >/dev/null || fail "Install Docker Engine and the Compose plugin."
docker compose version >/dev/null || fail "Docker Compose is required."
case "${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}" in
    unix://*) ;;
    *) fail "Select a local Docker Engine socket." ;;
esac
docker info >/dev/null || fail "Start the local Docker engine and check socket permissions."
case "${1:-}" in
    --offline) set -- --no-build --pull never ;;
    "") set -- --build ;;
    *) fail "Usage: ./Start-Kashif.sh [--offline]" ;;
esac
docker compose up "$@" --detach --wait --wait-timeout 300 || fail "Kashif startup failed. Check docker compose ps."
echo "Kashif AI: $url"
password=$(docker compose run --rm --no-deps -T setup welcome) || fail "Could not check first login."
if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null; then
    xdg-open "$url" >/dev/null 2>&1 &
fi
if [ -n "$password" ]; then
    case "$password" in *[!a-zA-Z0-9_-]*) fail "Invalid setup response." ;; esac
    [ "${#password}" -eq 32 ] || fail "Invalid setup response."
    if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v zenity >/dev/null; then
        printf 'Manager: 24164341@su.edu.ye\nTemporary password (change at first login):\n%s\n' "$password" |
            zenity --text-info --title="Kashif AI - First login" --width=500 --height=200 || true
    elif [ -t 1 ]; then
        printf 'Manager: 24164341@su.edu.ye\nTemporary password (change at first login): %s\n' "$password"
    else
        echo "First login pending. Open the launcher in a local terminal or with Zenity."
    fi
fi
unset password
