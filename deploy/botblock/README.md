# Bot blocker: the firewall half

The site blocks bad addresses by itself (`server/src/lib/bot-blocker.ts`): a
blocked address gets `403` from the API. These scripts add the second layer
IndieCrowdfund uses: the same addresses are dropped by the Linux firewall, so
their traffic never reaches nginx at all. Optional, and safe to add later.

The app appends each newly blocked address to `/tmp/botblock-pending`.
`botblock-watcher` (root) turns that into an iptables DROP rule within five
seconds; `botblock-sync` (cron) reconciles the firewall with the `BlockedIP`
table every five minutes, which also lifts blocks that expired or that you
removed under Admin → Security.

## Install (once, as root, on the server)

```bash
cd /opt/comicbistro/deploy/botblock
sudo install -m 755 botblock-watcher.sh /usr/local/bin/botblock-watcher
sudo install -m 755 botblock-sync.sh /usr/local/bin/botblock-sync
sudo install -m 755 botblock-manual.sh /usr/local/bin/botblock-manual
sudo cp botblock-watcher.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now botblock-watcher
( sudo crontab -l 2>/dev/null; echo '*/5 * * * * /usr/local/bin/botblock-sync >> /var/log/botblock.log 2>&1' ) | sudo crontab -
```

`botblock-sync` reads the database login from `/opt/comicbistro/.env`
(`BOTBLOCK_ENV_FILE` points it elsewhere) and needs `psql`.

## nginx

`deploy/nginx.conf` has a `location` that sends scanner paths (`/.env`,
`/wp-login.php`, anything ending `.php`, …) to the API so they are blocked on
sight. Copy that block into the live site file and reload nginx, or scanners
only ever see the single-page app's home page and are never caught.

## Check it

```bash
sudo systemctl status botblock-watcher
sudo iptables -L BOTBLOCK -n | head
tail /var/log/botblock-watcher.log
```

Blocked addresses, what was flagged, and unblock / block by hand:
**Admin → Security**.
