# Deploying to the DigitalOcean droplet

Target: Ubuntu 24.04, Node 22, PostgreSQL 16, Apache + certbot. The droplet is shared with other apps.

| | |
|---|---|
| App user | `memepay` (no root; may only restart its own service) |
| App port | `127.0.0.1:3200` (not public; Apache proxies to it) |
| Smoke-test port | `127.0.0.1:3201` (used for a few seconds during each deploy) |
| Process manager | systemd unit `memepay`, `MemoryMax=512M` |
| Releases | `/home/memepay/app/releases/<id>`, `current` symlink, last 3 kept |
| Secrets | `/home/memepay/.env` (mode 600), only on the server |
| Domain (testing) | `memepay.<IP-with-dashes>.sslip.io` |

## One-time setup (as root on the droplet)

First set your domain in the shell (replace the IP with yours, using dashes):

```bash
DOMAIN=memepay.1-2-3-4.sslip.io
```

### 1. Deploy user

```bash
adduser --disabled-password --gecos "" memepay && mkdir -p /home/memepay/app/releases && chown -R memepay:memepay /home/memepay/app
```

```bash
echo 'memepay ALL=(root) NOPASSWD: /usr/bin/systemctl restart memepay, /usr/bin/systemctl status memepay' > /etc/sudoers.d/memepay && chmod 440 /etc/sudoers.d/memepay && visudo -c
```

Check that the deploy user can find Node. It should print v22.x:

```bash
sudo -u memepay bash -c 'node -v && npm -v'
```

### 2. Database and .env

This creates a random database password and writes it straight into `.env`. The password is never printed.

```bash
PW=$(openssl rand -hex 24) && sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE USER memepay WITH PASSWORD '$PW';" -c "CREATE DATABASE memepay OWNER memepay;" && cat > /home/memepay/.env <<ENVFILE
APP_URL=https://$DOMAIN
DATABASE_URL=postgresql://memepay:$PW@127.0.0.1:5432/memepay
SOLANA_CLUSTER=mainnet-beta
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=PUT_YOUR_HELIUS_KEY_HERE
USDC_MINT=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
PRIORITY_FEE_MICROLAMPORTS=50000
MAX_PRIORITY_FEE_MICROLAMPORTS=2000000
PAYMENT_TTL_MINUTES=15
ENABLE_DRY_RUN_API=false
ENVFILE
chown memepay:memepay /home/memepay/.env && chmod 600 /home/memepay/.env && unset PW
```

Then open the file and put your Helius key into `SOLANA_RPC_URL`:

```bash
nano /home/memepay/.env
```

### 3. systemd service

This is the same unit as `deploy/memepay.service`; keep the two in sync.

```bash
cat > /etc/systemd/system/memepay.service <<'UNIT'
[Unit]
Description=Meme Pay (Next.js standalone)
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=memepay
Group=memepay
WorkingDirectory=/home/memepay/app/current/app
EnvironmentFile=/home/memepay/.env
Environment=NODE_ENV=production
Environment=PORT=3200
Environment=HOSTNAME=127.0.0.1
ExecStart=/usr/bin/env node server.js
Restart=always
RestartSec=3
MemoryMax=512M
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/home/memepay/app

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable memepay
```

This enables the service but does not start it. The first deploy starts it.

### 4. Apache reverse proxy and HTTPS

```bash
a2enmod proxy proxy_http headers && cat > /etc/apache2/sites-available/memepay.conf <<VHOST
<VirtualHost *:80>
    ServerName $DOMAIN
    ProxyPreserveHost On
    ProxyPass        / http://127.0.0.1:3200/
    ProxyPassReverse / http://127.0.0.1:3200/
    ErrorLog  \${APACHE_LOG_DIR}/memepay-error.log
    CustomLog \${APACHE_LOG_DIR}/memepay-access.log combined
</VirtualHost>
VHOST
a2ensite memepay && apache2ctl configtest && systemctl reload apache2
```

```bash
certbot --apache -d "$DOMAIN" --redirect
```

This only adds a new virtual host, so your other sites keep working.

### 5. GitHub deploy key and secrets

On **your laptop**:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/memepay_deploy -N "" -C "github-actions-memepay"
```

```bash
cat ~/.ssh/memepay_deploy.pub | ssh root@YOUR_DROPLET_IP "mkdir -p /home/memepay/.ssh && cat >> /home/memepay/.ssh/authorized_keys && chown -R memepay:memepay /home/memepay/.ssh && chmod 700 /home/memepay/.ssh && chmod 600 /home/memepay/.ssh/authorized_keys"
```

```bash
ssh-keyscan -t ed25519 YOUR_DROPLET_IP
```

Then in the GitHub repo, go to **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret | Value |
|---|---|
| `DEPLOY_SSH_KEY` | full output of `cat ~/.ssh/memepay_deploy` |
| `DEPLOY_HOST` | droplet IP |
| `DEPLOY_USER` | `memepay` |
| `DEPLOY_KNOWN_HOSTS` | output of the `ssh-keyscan` command |

## Deploying

- **Automatically:** every push to `main` runs the tests, builds, and deploys.
- **By hand:** in GitHub, open **Actions → CI / Deploy → Run workflow** and pick a branch.

On each release, the server runs `deploy/remote-deploy.sh`, which:

1. Installs the Prisma CLI into `~/tools`. This happens only when its version changes; it is about 250 MB, downloaded once.
2. Runs `prisma migrate deploy`.
3. Starts the new release on `:3201` and waits for `/api/health`. If that fails, it deletes the release, keeps its log as `~/app/failed-<id>.log`, and **does not touch the live site**.
4. Switches the `current` symlink and restarts `memepay`. If the live health check then fails, it rolls back automatically.
5. Keeps the last 3 releases.

## Day-to-day

```bash
systemctl status memepay
```

```bash
journalctl -u memepay -f
```

```bash
curl -s http://127.0.0.1:3200/api/health
```

To roll back to the previous release (running it again undoes the rollback):

```bash
sudo -u memepay bash /home/memepay/app/current/deploy/rollback.sh
```

After editing `/home/memepay/.env`, restart the app:

```bash
systemctl restart memepay
```
