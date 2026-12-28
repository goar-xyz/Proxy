# Setup Guide — `goar-xyz/Proxy`

This package uses **two separate GitHub Actions workflows**:

1. **`.github/workflows/daily-proxy-sync.yml`** (`Hourly Proxy Sync (GeoLite2)`) — runs every hour (`15 * * * *`) in `full` mode (concurrency group: `hourly-proxy-sync`).
2. **`.github/workflows/check-proxies.yml`** (`Quick Proxy Check (Webhook)`) — separate, fast workflow triggered solely by your GitHub webhook (`repository_dispatch: check-proxies`) or manual dispatch, running `merge_only` mode so submitted proxies are checked, enriched via GeoLite2, and merged immediately (concurrency group: `quick-proxy-check`).

Both workflows share the same root-level `sync_proxies.py` and use all three offline **MaxMind GeoLite2** `.mmdb` databases from [`6Kmfi6HP/maxmind`](https://github.com/6Kmfi6HP/maxmind) with **no `ip-api.com` fallback**. Both run `git pull --rebase` before pushing so hourly syncs and quick webhook checks don't collide.

## 1. Extract & Push to GitHub

```bash
unzip -o goar-xyz-proxy.zip -d /path/to/Proxy
cd /path/to/Proxy
git add index.html sync_proxies.py README.md openapi.json SETUP.md \
  .github/workflows/daily-proxy-sync.yml \
  .github/workflows/check-proxies.yml \
  data/submissions/.gitkeep
git commit -m "chore: split hourly sync and quick webhook check workflows"
git push origin main
```

Pushing `sync_proxies.py` or `.github/workflows/daily-proxy-sync.yml` automatically triggers the first hourly sync run.

## 2. Enable GitHub Pages & Actions Permissions

1. Open **Settings → Pages** → **Deploy from a branch** → branch **`main`**, folder **`/ (root)`** → **Save**.
2. Open **Settings → Actions → General → Workflow permissions** → select **Read and write permissions** → **Save**.

## 3. Trigger the Quick Proxy Check Workflow via GitHub Webhook

`check-proxies.yml` listens for `repository_dispatch` events with `event_type: "check-proxies"`:

- **Endpoint:** `https://api.github.com/repos/goar-xyz/Proxy/dispatches`
- **Payload:**
  ```json
  {
    "event_type": "check-proxies",
    "client_payload": {
      "custom_proxies": "1.2.3.4:8080\n5.6.7.8:1080",
      "timeout": "6",
      "concurrency": "400"
    }
  }
  ```

### Test with `curl`

```bash
curl -X POST \
  -H "Accept: application/vnd.github+json" \
  -H "Authorization: Bearer YOUR_GITHUB_TOKEN" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  https://api.github.com/repos/goar-xyz/Proxy/dispatches \
  -d '{
    "event_type": "check-proxies",
    "client_payload": {
      "custom_proxies": "1.2.3.4:8080\n5.6.7.8:1080"
    }
  }'
```

A `204 No Content` response queues **Quick Proxy Check (Webhook)** immediately without waiting on the hourly sync.

### Connect `index.html` (`WEBHOOK_URL`)

Set `WEBHOOK_URL` near line 297 in `index.html`:

```js
const WEBHOOK_URL = 'https://your-webhook-endpoint.example/check';
```

(Never put a GitHub PAT directly inside public `index.html` — keep the token on your webhook listener that forwards POSTs to `https://api.github.com/repos/goar-xyz/Proxy/dispatches`.)

## 4. Large Lists (10,000+ Proxies)

For batches over the ~60 KB inline webhook limit (~3,000 proxies):
- Commit `.txt` files into `data/submissions/` (picked up automatically on the next hourly sync), or
- Run locally:
  ```bash
  pip install aiohttp aiohttp-socks maxminddb
  python3 sync_proxies.py --input my_proxies.txt --mode merge_only
  ```

## 5. Included Files

| Path | Purpose |
| --- | --- |
| `.github/workflows/daily-proxy-sync.yml` | Hourly full feed sync (`15 * * * *`, 45m timeout, `hourly-proxy-sync` group) |
| `.github/workflows/check-proxies.yml` | Separate fast webhook quick-check (`repository_dispatch: check-proxies`, 10m timeout, `quick-proxy-check` group) |
| `sync_proxies.py` | Async HTTP/SOCKS4/SOCKS5 checker, unique `exitIp` dedup, offline GeoLite2 enricher |
| `index.html` | Single-file minimal web app (browser, Checker, API, Stats, Docs, legal modals, Terms gate) |
| `openapi.json` | OpenAPI 3.0.3 spec for public live/type/country endpoints |
| `README.md` | Public repository documentation |
| `SETUP.md` | Deployment and two-workflow GitHub webhook setup guide |
| `data/submissions/.gitkeep` | Folder placeholder for large batch `.txt` submissions |
