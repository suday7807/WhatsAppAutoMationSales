#!/usr/bin/env bash
# One-time (and update) setup for WA Outreach on an Ubuntu server, e.g. Oracle Cloud's free Ampere VM.
# Run from the unpacked project:   bash ~/wa-outreach/deploy/setup-oracle.sh
# Safe to run again after uploading a new pack: code is rebuilt, your data and WhatsApp login are kept.
set -euo pipefail
cd "$(dirname "$0")" # the deploy/ folder

echo "== 1/5 Docker"
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi
DOCKER="sudo docker"

echo "== 2/5 Firewall (open ports 80 and 443)"
# Oracle's Ubuntu images block everything except SSH in iptables. (You must ALSO add ingress rules for
# 80/443 in the Oracle console: Networking > VCN > Security List. See ORACLE-SETUP.md.)
for port in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null ||
    sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport "$port" -j ACCEPT
done
if command -v netfilter-persistent >/dev/null 2>&1; then sudo netfilter-persistent save >/dev/null 2>&1 || true; fi

echo "== 3/5 Settings"
if [ ! -f .env ]; then
  IP="$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)"
  DOMAIN="$(echo "$IP" | tr . -).sslip.io"
  while true; do
    read -rsp "Choose a panel password (at least 8 characters): " PW; echo
    [ "${#PW}" -ge 8 ] && break
    echo "Too short, try again."
  done
  printf 'DOMAIN=%s\nAPP_PASSWORD=%s\n' "$DOMAIN" "$PW" > .env
  chmod 600 .env
  echo "Saved deploy/.env"
fi
# shellcheck disable=SC1091
. ./.env

echo "== 4/5 Build (first time takes 5-10 minutes)"
$DOCKER compose build

# Restore the data packed on the laptop, only into an empty server (never overwrites).
if [ -d ../data-backup ]; then
  echo "Restoring your data from the laptop (if the server has none yet)..."
  $DOCKER compose run --rm --no-deps -v "$(realpath ../data-backup)":/restore:ro --entrypoint sh app -c \
    'if [ -f /data/db.sqlite ]; then echo "Server already has data, skipping restore."; else cp -r /restore/. /data/ && echo "Data restored."; fi'
  rm -rf ../data-backup
fi

echo "== 5/5 Start"
$DOCKER compose up -d
sleep 5
$DOCKER compose ps

echo ""
echo "Done. Open on your phone:  https://$DOMAIN"
echo "(The HTTPS certificate can take a minute the first time.)"
echo "Logs:     cd $(pwd) && sudo docker compose logs -f app"
