#!/usr/bin/env bash
# VPS Hardening & Deployment Bootstrap Script (Ubuntu 22.04/24.04)
# Configures UFW firewall (22, 80, 443 open; 5432 locked), Nginx, Certbot SSL, and 02:00 AM pg_dump cron.

set -euo pipefail

DOMAIN="${1:-api.yourdomain.com}"
EMAIL="${2:-admin@yourdomain.com}"

echo "=== 1. Configuring UFW Firewall ==="
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp comment 'SSH'
sudo ufw allow 80/tcp comment 'HTTP (Certbot & redirect)'
sudo ufw allow 443/tcp comment 'HTTPS'
sudo ufw deny 5432/tcp comment 'Block external PostgreSQL access'
sudo ufw --force enable
sudo ufw status verbose

echo "=== 2. Installing Nginx & Certbot ==="
sudo apt-get update
sudo apt-get install -y nginx certbot python3-certbot-nginx

echo "=== 3. Provisioning SSL Certificate for ${DOMAIN} ==="
sudo mkdir -p /var/www/certbot
sudo certbot --nginx -d "${DOMAIN}" --non-interactive --agree-tos -m "${EMAIL}" --redirect

echo "=== 4. Installing Daily 02:00 AM PostgreSQL Backup Cronjob ==="
sudo mkdir -p /opt/tiktok-shop/scripts
sudo cp "$(dirname "$0")/pg-backup.sh" /opt/tiktok-shop/scripts/pg-backup.sh
sudo chmod +x /opt/tiktok-shop/scripts/pg-backup.sh

CRON_LINE="0 2 * * * /opt/tiktok-shop/scripts/pg-backup.sh >> /var/log/tiktok-pg-backup.log 2>&1"
(sudo crontab -l 2>/dev/null | grep -v "pg-backup.sh"; echo "${CRON_LINE}") | sudo crontab -

echo "=== VPS Setup Completed! ==="
echo "Next steps:"
echo "  1. Copy deploy/nginx/tiktok-api.conf to /etc/nginx/sites-available/ and update server_name."
echo "  2. Enable site & run: sudo nginx -t && sudo systemctl reload nginx"
echo "  3. Set production secrets in .env (COOKIE_SECURE=true, CORS_ORIGINS, CHROME_EXTENSION_ID)."
echo "  4. Start stack: docker compose up -d --build"
