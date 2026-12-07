from __future__ import annotations

import concurrent.futures
import http.cookiejar
import json
import os
import re
import shutil
import socket
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

BASE_URL = "https://checker.net"
CHUNK_SIZE = 200
SERVICES = [
    "facebook", "google", "yandex", "tiktok", "youtube",
    "vk", "twitch", "spotify", "twitter", "instagram", "pinterest",
]

# 38 live-verified public proxy feeds across 18 providers
PUBLIC_FEEDS: list[tuple[str, str, str]] = [
    ("monosans", "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/all.txt", "text"),
    ("maximilianfeix", "https://raw.githubusercontent.com/maximilianfeix/free-proxy-list/main/http.txt", "text"),
    ("maximilianfeix", "https://raw.githubusercontent.com/maximilianfeix/free-proxy-list/main/socks4.txt", "text"),
    ("maximilianfeix", "https://raw.githubusercontent.com/maximilianfeix/free-proxy-list/main/socks5.txt", "text"),
    ("proxmint", "https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/http.txt", "text"),
    ("proxmint", "https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/socks4.txt", "text"),
    ("proxmint", "https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/socks5.txt", "text"),
    ("proxio", "https://raw.githubusercontent.com/proxio-io/proxy-list/main/http.txt", "text"),
    ("proxio", "https://raw.githubusercontent.com/proxio-io/proxy-list/main/socks4.txt", "text"),
    ("proxio", "https://raw.githubusercontent.com/proxio-io/proxy-list/main/socks5.txt", "text"),
    ("proxyscrape_gh", "https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/all/data.txt", "text"),
    ("proxyscrape_api", "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=ipport&format=text", "text"),
    ("vakhov", "https://vakhov.github.io/fresh-proxy-list/http.txt", "text"),
    ("vakhov", "https://vakhov.github.io/fresh-proxy-list/socks4.txt", "text"),
    ("vakhov", "https://vakhov.github.io/fresh-proxy-list/socks5.txt", "text"),
    ("TheSpeedX", "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt", "text"),
    ("TheSpeedX", "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt", "text"),
    ("TheSpeedX", "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt", "text"),
    ("proxifly", "https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/all/data.txt", "text"),
    ("thordata", "https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/http.txt", "text"),
    ("thordata", "https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/socks4.txt", "text"),
    ("thordata", "https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/socks5.txt", "text"),
    ("openproxylist", "https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt", "text"),
    ("openproxylist", "https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS4_RAW.txt", "text"),
    ("openproxylist", "https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS5_RAW.txt", "text"),
    ("geonode", "https://proxylist.geonode.com/api/proxy-list?limit=500&page=1&sort_by=lastChecked&sort_type=desc", "json"),
    ("geonode", "https://proxylist.geonode.com/api/proxy-list?limit=500&page=2&sort_by=lastChecked&sort_type=desc", "json"),
    ("iplocate", "https://raw.githubusercontent.com/iplocate/free-proxy-list/main/all-proxies.txt", "text"),
    ("komutan234", "https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/http.txt", "text"),
    ("komutan234", "https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks4.txt", "text"),
    ("komutan234", "https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks5.txt", "text"),
    ("zloi_hideip", "https://raw.githubusercontent.com/zloi-user/hideip.me/master/http.txt", "text"),
    ("zloi_hideip", "https://raw.githubusercontent.com/zloi-user/hideip.me/master/socks4.txt", "text"),
    ("zloi_hideip", "https://raw.githubusercontent.com/zloi-user/hideip.me/master/socks5.txt", "text"),
    ("sunny9577", "https://sunny9577.github.io/proxy-scraper/proxies.txt", "text"),
    ("mmpx12", "https://raw.githubusercontent.com/mmpx12/proxy-list/master/http.txt", "text"),
    ("mmpx12", "https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks4.txt", "text"),
    ("mmpx12", "https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks5.txt", "text"),
    ("jetkai", "https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies.txt", "text"),
]

DATA_DIR = Path(os.getenv("DATA_DIR", "data"))
LIVE_DIR = DATA_DIR / "live"
COUNTRY_DIR = DATA_DIR / "country"
TYPE_DIR = DATA_DIR / "type"
ARCHIVE_DIR = DATA_DIR / "archive"
DAILY_DIR = ARCHIVE_DIR / "daily"

CHECK_TIMEOUT = max(1, min(60, int(os.getenv("CHECK_TIMEOUT", "10") or "10")))
MAX_ARCHIVES = max(0, int(os.getenv("MAX_ARCHIVES", "0") or "0"))
MAX_PROXIES = max(0, int(os.getenv("MAX_PROXIES", "0") or "0"))
BATCH_SIZE = max(50, min(25000, int(os.getenv("BATCH_SIZE", "1000") or "1000")))
BATCH_COOLDOWN = max(0, int(os.getenv("BATCH_COOLDOWN", "5") or "5"))
ENRICH_LIVE = os.getenv("ENRICH_LIVE", "1").strip().lower() not in ("0", "false", "no")
INCLUDE_PUBLIC_FEEDS = os.getenv("INCLUDE_PUBLIC_FEEDS", "1").strip().lower() not in ("0", "false", "no")
STREAM_IDLE_TIMEOUT = max(20, int(os.getenv("STREAM_IDLE_TIMEOUT", "90") or "90"))
STREAM_MAX_SECONDS = max(60, int(os.getenv("STREAM_MAX_SECONDS", "480") or "480"))
MAX_RUN_MINUTES = max(5, int(os.getenv("MAX_RUN_MINUTES", "75") or "75"))
DEBUG = os.getenv("DEBUG", "1").strip().lower() not in ("0", "false", "no")

HEADERS = {
    "User-Agent": os.getenv(
        "USER_AGENT",
        "Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)",
    ),
    "Accept": "application/json",
}

IP_PORT_RE = re.compile(r"\b(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})\b")
cookie_jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookie_jar))
RUN_START = time.monotonic()


def log(msg: str, level: str = "INFO") -> None:
    if level == "DEBUG" and not DEBUG:
        return
    elapsed = time.monotonic() - RUN_START
    ts = datetime.now(timezone.utc).strftime("%H:%M:%S")
    print(f"[{ts} +{elapsed:6.1f}s] [{level}] {msg}", flush=True)


def uuidv7() -> str:
    ts_ms = int(time.time() * 1000)
    b = bytearray(os.urandom(16))
    b[0] = (ts_ms >> 40) & 0xFF
    b[1] = (ts_ms >> 32) & 0xFF
    b[2] = (ts_ms >> 24) & 0xFF
    b[3] = (ts_ms >> 16) & 0xFF
    b[4] = (ts_ms >> 8) & 0xFF
    b[5] = ts_ms & 0xFF
    b[6] = (b[6] & 0x0F) | 0x70
    b[8] = (b[8] & 0x3F) | 0x80
    h = b.hex()
    return f"{h[:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:]}"


def request_json(path: str, method: str = "GET", payload: dict | None = None, timeout: int = 25, retries: int = 4) -> dict:
    url = BASE_URL + path
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req_headers = dict(HEADERS)
    if data is not None:
        req_headers["Content-Type"] = "application/json"

    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        t0 = time.monotonic()
        req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", "replace")
                ms = round((time.monotonic() - t0) * 1000)
                log(f"{method} {path} -> HTTP {resp.status} ({ms} ms, {len(raw)} bytes)", "DEBUG")
                return json.loads(raw) if raw.strip() else {}
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")
            ms = round((time.monotonic() - t0) * 1000)
            last_err = RuntimeError(f"{method} {path} -> HTTP {e.code} ({ms} ms): {body[:240]}")
            log(f"{last_err} (attempt {attempt}/{retries})", "WARN")
            if e.code in (408, 429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(min(12, 2 * attempt))
                continue
            raise last_err
        except Exception as e:
            ms = round((time.monotonic() - t0) * 1000)
            last_err = RuntimeError(f"{method} {path} -> {type(e).__name__}: {e} ({ms} ms)")
            log(f"{last_err} (attempt {attempt}/{retries})", "WARN")
            if attempt < retries:
                time.sleep(min(12, 2 * attempt))
                continue
            raise last_err
    raise last_err or RuntimeError(f"Failed {method} {path}")


def strip_scheme(dsn: str) -> str:
    return re.sub(r"^[a-zA-Z0-9+.-]+://", "", dsn.strip()).rstrip("/")


def canonical_host_port(raw: str) -> str:
    s = raw.strip()
    if not s or s.startswith("#"):
        return ""
    return strip_scheme(s).lower()


def redact_dsn(dsn: str) -> str:
    m = re.match(r"^([a-zA-Z0-9+.-]+://)([^/@\s]+)@(.+)$", dsn)
    if m:
        return f"{m.group(1)}***:***@{m.group(3)}"
    m2 = re.match(r"^([^/@\s:]+:[^/@\s]+)@(.+)$", dsn)
    if m2:
        return f"***:***@{m2.group(2)}"
    return dsn


def pull_single_public_feed(feed: tuple[str, str, str]) -> tuple[str, list[str]]:
    name, url, kind = feed
    req = urllib.request.Request(url, headers={"User-Agent": HEADERS["User-Agent"]})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            body = r.read().decode("utf-8", "ignore")
    except Exception as e:
        log(f"Public feed {name} ({url}): FAILED ({e})", "WARN")
        return name, []

    out: list[str] = []
    if kind == "json":
        try:
            j = json.loads(body)
            for item in (j.get("data") or j.get("proxies") or []):
                ip = str(item.get("ip") or item.get("host") or "").strip()
                port = str(item.get("port") or "").strip()
                if ip and port.isdigit() and 1 <= int(port) <= 65535:
                    out.append(f"{ip}:{port}")
        except Exception:
            pass
    else:
        for ip, port in IP_PORT_RE.findall(body):
            p = int(port)
            if 1 <= p <= 65535:
                out.append(f"{ip}:{p}")
    return name, out


def pull_all_sources() -> tuple[list[dict], list[str], int, dict[str, int]]:
    """Pull all checker.net archive dates + all 18 verified public providers, deduplicating by host:port."""
    seen: set[str] = set()
    ordered: list[str] = []
    raw_total = 0
    provider_counts: dict[str, int] = defaultdict(int)

    # 1. Pull checker.net archives one by one
    idx = request_json("/v1/landing/archive")
    items = [x for x in (idx.get("data", {}).get("items") or []) if x.get("date") and int(x.get("proxyCount", 0)) > 0]
    if MAX_ARCHIVES > 0:
        items = items[:MAX_ARCHIVES]

    log(f"Found {len(items)} non-empty checker.net archive date(s) to pull.")
    for i, entry in enumerate(items, 1):
        dt = entry["date"]
        try:
            day = request_json(f"/v1/landing/archive/{urllib.parse.quote(dt)}")
            plist = day.get("data", {}).get("proxyList") or []
            raw_total += len(plist)
            added = 0
            for raw in plist:
                canon = canonical_host_port(str(raw))
                if canon and canon not in seen:
                    seen.add(canon)
                    ordered.append(canon)
                    added += 1
                    provider_counts["checker.net"] += 1
            log(f"Archive ({i}/{len(items)}) {dt}: pulled={len(plist)} new_unique=+{added}")
        except Exception as e:
            log(f"Archive ({i}/{len(items)}) {dt}: FAILED ({e})", "WARN")

    # 2. Pull all 38 verified public provider URLs concurrently
    if INCLUDE_PUBLIC_FEEDS:
        log(f"Pulling {len(PUBLIC_FEEDS)} live-verified public feeds across 18 providers...")
        with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
            for name, entries in pool.map(pull_single_public_feed, PUBLIC_FEEDS):
                raw_total += len(entries)
                added = 0
                for raw in entries:
                    canon = canonical_host_port(raw)
                    if canon and canon not in seen:
                        seen.add(canon)
                        ordered.append(canon)
                        added += 1
                        provider_counts[name] += 1
                if entries:
                    log(f"Public feed {name}: pulled={len(entries)} new_unique=+{added}", "DEBUG")

    log(f"All sources pulled: raw={raw_total}, unique_host_ports={len(ordered)}, providers={len(provider_counts)}")
    return items, ordered, raw_total, dict(sorted(provider_counts.items()))


def run_check_batch(
    batch: list[str],
    stage: str,
    batch_idx: int,
    total_batches: int,
    check_type: str,
    services: list[str],
) -> tuple[dict[str, dict], dict]:
    """Submit a batch to checker.net, verify /info, and stream NDJSON with 90s idle & wall-clock protection."""
    req_id = uuidv7()
    batch_start = time.monotonic()
    tag = f"[{stage} {batch_idx}/{total_batches}]"
    log(f"{tag} Start req_id={req_id} count={len(batch)} type={check_type} services={len(services)} timeout={CHECK_TIMEOUT}s")

    first_res = request_json(
        f"/v1/landing/check/{req_id}",
        method="POST",
        payload={
            "dsnList": batch[:CHUNK_SIZE],
            "services": services,
            "checkType": check_type,
            "timeout": CHECK_TIMEOUT,
            "archiveEnabled": False,
        },
    )
    d0 = first_res.get("data") or {}
    server_limit = int(d0.get("limit") or 30000)
    accepted = int(d0.get("dsnCount") or 0)
    skipped = int(d0.get("skippedCount") or 0)
    bad = len(d0.get("bad") or [])
    capped = batch[:server_limit]

    for off in range(CHUNK_SIZE, len(capped), CHUNK_SIZE):
        chunk = capped[off : off + CHUNK_SIZE]
        add_res = request_json(
            f"/v1/landing/check/{req_id}/add",
            method="POST",
            payload={"dsnList": chunk, "archiveEnabled": False},
        )
        da = add_res.get("data") or {}
        accepted += int(da.get("dsnCount") or 0)
        skipped += int(da.get("skippedCount") or 0)
        bad += len(da.get("bad") or [])

    info = request_json(f"/v1/landing/check/info/{req_id}")
    info_data = info.get("data") or {}
    expected_count = int(info_data.get("proxyCount") or accepted or len(capped))
    log(f"{tag} Queued: accepted={accepted} skipped={skipped} bad={bad} info.proxyCount={expected_count}")

    stream_url = f"{BASE_URL}/v1/landing/check/result/{req_id}/stream"
    stream_headers = dict(HEADERS)
    stream_headers["Accept"] = "application/x-ndjson"

    resp = None
    for attempt in range(1, 16):
        req = urllib.request.Request(stream_url, headers=stream_headers, method="GET")
        try:
            resp = opener.open(req, timeout=STREAM_IDLE_TIMEOUT)
            log(f"{tag} Stream opened HTTP {resp.status} (attempt {attempt})", "DEBUG")
            break
        except urllib.error.HTTPError as e:
            if e.code in (404, 503):
                log(f"{tag} Warming up HTTP {e.code} (attempt {attempt}/15)", "DEBUG")
                time.sleep(1.5)
                continue
            raise

    if resp is None:
        raise RuntimeError(f"Stream did not become ready for {req_id}")

    live: dict[str, dict] = {}
    seen_lines = 0
    last_pct = 0
    conn_errors = 0
    last_log_t = time.monotonic()
    stream_start = time.monotonic()
    stop_reason = "eof"
    checked_at = datetime.now(timezone.utc).isoformat()

    try:
        with resp:
            while True:
                if (time.monotonic() - stream_start) > STREAM_MAX_SECONDS:
                    stop_reason = f"wall_timeout_{STREAM_MAX_SECONDS}s"
                    log(f"{tag} Wall-clock cap ({STREAM_MAX_SECONDS}s); stopping batch cleanly.", "WARN")
                    break

                try:
                    raw_line = resp.readline()
                except (TimeoutError, socket.timeout):
                    stop_reason = f"idle_timeout_{STREAM_IDLE_TIMEOUT}s"
                    log(f"{tag} Idle timeout ({STREAM_IDLE_TIMEOUT}s) at {seen_lines}/{expected_count} (p={last_pct}%).", "WARN")
                    break

                if not raw_line:
                    break

                line = raw_line.decode("utf-8", "replace").strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue

                seen_lines += 1
                if isinstance(obj.get("p"), (int, float)):
                    last_pct = int(obj["p"])

                http_info = obj.get("http") or {}
                socks_info = obj.get("socks") or {}
                http_ok = bool(http_info.get("s"))
                socks_ok = bool(socks_info.get("s"))

                if not (http_ok or socks_ok):
                    err_str = str(http_info.get("err") or socks_info.get("err") or "")
                    if "Too many open connections" in err_str:
                        conn_errors += 1
                else:
                    active = http_info if http_ok else socks_info
                    detail = active.get("d") or socks_info.get("d") or http_info.get("d") or {}
                    raw_dsn = redact_dsn(str(obj.get("dsn") or "").strip())
                    if raw_dsn:
                        host_port = canonical_host_port(raw_dsn)
                        svcs_list = (obj.get("s") or {}).get("l") or []
                        open_svcs = sorted(x["c"] for x in svcs_list if x.get("s") and x.get("c"))
                        protocols: list[str] = []
                        uris: list[str] = []
                        if http_ok:
                            protocols.append("http")
                            uris.append(f"http://{host_port}")
                        if socks_ok:
                            protocols.append("socks5")
                            uris.append(f"socks5://{host_port}")

                        live[host_port] = {
                            "dsn": host_port,
                            "uris": uris,
                            "protocols": protocols,
                            "http": http_ok,
                            "socks5": socks_ok,
                            "exitIp": str(active.get("ip") or "").strip(),
                            "countryCode": str(detail.get("cc") or "").upper() or "UNKNOWN",
                            "country": detail.get("c") or "",
                            "city": detail.get("ct") or "",
                            "ipType": str(detail.get("t") or "Unknown"),
                            "score": obj.get("sc"),
                            "latencyMs": round(float(active["t"]) * 1000) if isinstance(active.get("t"), (int, float)) else None,
                            "openServices": open_svcs,
                            "checkedAt": checked_at,
                        }

                now_t = time.monotonic()
                if (now_t - last_log_t) >= 10.0 or seen_lines == expected_count:
                    log(f"{tag} Stream: seen={seen_lines}/{expected_count} p={last_pct}% live={len(live)} conn_err={conn_errors}", "DEBUG")
                    last_log_t = now_t

                if last_pct >= 100 and seen_lines >= expected_count:
                    stop_reason = "complete_100"
                    break
    except Exception as e:
        stop_reason = f"stream_error:{type(e).__name__}"
        log(f"{tag} Stream interrupted ({e}); keeping {len(live)} live proxies.", "WARN")

    dur = round(time.monotonic() - batch_start, 1)
    stats = {
        "stage": stage,
        "batch": batch_idx,
        "requestId": req_id,
        "submitted": len(capped),
        "expected": expected_count,
        "seen": seen_lines,
        "live": len(live),
        "connErrors": conn_errors,
        "lastPct": last_pct,
        "stopReason": stop_reason,
        "seconds": dur,
    }
    log(f"{tag} Done in {dur}s: seen={seen_lines}/{expected_count} live={len(live)} conn_err={conn_errors} reason={stop_reason}")
    return live, stats


def rank_record(rec: dict) -> tuple[int, float, int, int]:
    """Higher tuple wins when two proxies share the same exitIp."""
    has_score = 1 if isinstance(rec.get("score"), (int, float)) else 0
    score = float(rec["score"]) if has_score else -1.0
    proto_count = len(rec.get("protocols") or [])
    neg_latency = -(rec["latencyMs"] if isinstance(rec.get("latencyMs"), int) else 999999)
    return (has_score, score, proto_count, neg_latency)


def deduplicate_strict_exit_ip(records: dict[str, dict]) -> tuple[list[dict], int, int]:
    """
    Guarantee every final live proxy exits from a totally distinct exitIp:
      - Drops any record missing a verified exitIp
      - Keeps strictly 1 best proxy per unique exitIp
    """
    best: dict[str, dict] = {}
    dropped_no_exit = 0
    for rec in records.values():
        exit_ip = str(rec.get("exitIp") or "").strip()
        if not exit_ip:
            dropped_no_exit += 1
            continue
        prev = best.get(exit_ip)
        if prev is None or rank_record(rec) > rank_record(prev):
            best[exit_ip] = rec
    collapsed = (len(records) - dropped_no_exit) - len(best)
    return list(best.values()), collapsed, dropped_no_exit


def reset_dir(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)


def write_lines(path: Path, lines: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(("\n".join(lines) + "\n") if lines else "", encoding="utf-8")


def write_json(path: Path, obj: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def load_canonical_set(path: Path, keep_scheme: bool = False) -> set[str]:
    if not path.exists():
        return set()
    out: set[str] = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        out.add(s.lower() if keep_scheme else canonical_host_port(s))
    return out


def main() -> int:
    today_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    now_iso = datetime.now(timezone.utc).isoformat()
    log(
        f"Config: TIMEOUT={CHECK_TIMEOUT}s MAX_ARCHIVES={MAX_ARCHIVES} MAX_PROXIES={MAX_PROXIES} "
        f"BATCH_SIZE={BATCH_SIZE} COOLDOWN={BATCH_COOLDOWN}s ENRICH_LIVE={ENRICH_LIVE} "
        f"PUBLIC_FEEDS={INCLUDE_PUBLIC_FEEDS} STREAM_IDLE={STREAM_IDLE_TIMEOUT}s MAX_RUN={MAX_RUN_MINUTES}m"
    )

    # 1. Pull all checker.net archives + all 18 live-verified public providers, deduplicated by host:port
    archive_meta, all_pulled_unique, raw_pulled, provider_counts = pull_all_sources()

    # 2. Update permanent deduplicated master archive (NEVER deleted)
    ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    DAILY_DIR.mkdir(parents=True, exist_ok=True)
    master_file = ARCHIVE_DIR / "master.txt"
    master_set = load_canonical_set(master_file, keep_scheme=False)
    before_master = len(master_set)
    master_set.update(all_pulled_unique)
    master_sorted = sorted(master_set)
    write_lines(master_file, master_sorted)
    log(f"Master archive updated: {before_master} -> {len(master_sorted)} (+{len(master_sorted) - before_master} new)")

    # 3. STAGE 1: Fast light filter (services=[])
    to_check = all_pulled_unique[:MAX_PROXIES] if MAX_PROXIES > 0 else all_pulled_unique
    stage1_live: dict[str, dict] = {}
    batch_reports: list[dict] = []

    if to_check:
        batches = [to_check[i : i + BATCH_SIZE] for i in range(0, len(to_check), BATCH_SIZE)]
        log(f"Stage 1 (light): checking {len(to_check)} unique proxies across {len(batches)} batch(es) of <= {BATCH_SIZE}.")
        for idx, batch in enumerate(batches, 1):
            if (time.monotonic() - RUN_START) / 60.0 >= MAX_RUN_MINUTES:
                log(f"Reached MAX_RUN_MINUTES ({MAX_RUN_MINUTES}m) before Stage-1 batch {idx}; proceeding to save.", "WARN")
                break
            try:
                batch_live, stats = run_check_batch(batch, "stage1-light", idx, len(batches), "light", [])
                stage1_live.update(batch_live)
                batch_reports.append(stats)
            except Exception as e:
                log(f"[stage1-light {idx}/{len(batches)}] FAILED: {e}", "WARN")
                batch_reports.append({"stage": "stage1-light", "batch": idx, "error": str(e)})
            if BATCH_COOLDOWN > 0 and idx < len(batches):
                time.sleep(BATCH_COOLDOWN)

    # 4. STAGE 2: Enrich ONLY Stage-1 live proxies with soft + 11 services
    final_live: dict[str, dict] = dict(stage1_live)
    if ENRICH_LIVE and stage1_live and (time.monotonic() - RUN_START) / 60.0 < MAX_RUN_MINUTES:
        live_dsns = sorted(stage1_live.keys())
        enrich_batch_size = min(500, BATCH_SIZE)
        e_batches = [live_dsns[i : i + enrich_batch_size] for i in range(0, len(live_dsns), enrich_batch_size)]
        log(f"Stage 2 (soft+services): enriching {len(live_dsns)} live proxies across {len(e_batches)} batch(es) of <= {enrich_batch_size}.")
        enriched: dict[str, dict] = {}
        for idx, batch in enumerate(e_batches, 1):
            if (time.monotonic() - RUN_START) / 60.0 >= MAX_RUN_MINUTES:
                log(f"Reached MAX_RUN_MINUTES ({MAX_RUN_MINUTES}m) during Stage 2; keeping collected results.", "WARN")
                break
            try:
                batch_live, stats = run_check_batch(batch, "stage2-soft", idx, len(e_batches), "soft", SERVICES)
                enriched.update(batch_live)
                batch_reports.append(stats)
            except Exception as e:
                log(f"[stage2-soft {idx}/{len(e_batches)}] FAILED: {e}", "WARN")
                batch_reports.append({"stage": "stage2-soft", "batch": idx, "error": str(e)})
            if BATCH_COOLDOWN > 0 and idx < len(e_batches):
                time.sleep(BATCH_COOLDOWN)
        for host, rec in enriched.items():
            final_live[host] = rec

    # 5. Strict unique exitIp deduplication (every kept proxy exits from a totally different IP)
    before_exit_dedup = len(final_live)
    deduped_records, collapsed_exits, dropped_no_exit = deduplicate_strict_exit_ip(final_live)
    log(
        f"Strict exitIp dedup: {before_exit_dedup} -> {len(deduped_records)} unique exit IPs "
        f"(-{collapsed_exits} duplicate exits, -{dropped_no_exit} missing exitIp)"
    )

    live_list = sorted(
        deduped_records,
        key=lambda x: (
            -(x["score"] if isinstance(x["score"], (int, float)) else -1.0),
            x["latencyMs"] if isinstance(x["latencyMs"], int) else 999999,
            x["dsn"],
        ),
    )

    all_live_uris: list[str] = []
    seen_uris: set[str] = set()
    for p in live_list:
        for u in p["uris"]:
            if u not in seen_uris:
                seen_uris.add(u)
                all_live_uris.append(u)

    # --- Renewed daily: data/live/ ---
    reset_dir(LIVE_DIR)
    write_lines(LIVE_DIR / "all.txt", all_live_uris)
    write_lines(LIVE_DIR / "plain.txt", [p["dsn"] for p in live_list])
    write_json(LIVE_DIR / "live.json", live_list)

    # --- Zone 1 (Renewed daily): data/country/ ---
    reset_dir(COUNTRY_DIR)
    country_mixed: dict[str, list[str]] = defaultdict(list)
    country_http: dict[str, list[str]] = defaultdict(list)
    country_socks5: dict[str, list[str]] = defaultdict(list)

    for p in live_list:
        cc = re.sub(r"[^A-Z0-9_-]", "", p["countryCode"]) or "UNKNOWN"
        for u in p["uris"]:
            country_mixed[cc].append(u)
        if p["http"]:
            country_http[cc].append(f"http://{p['dsn']}")
        if p["socks5"]:
            country_socks5[cc].append(f"socks5://{p['dsn']}")

    country_index = {}
    for cc in sorted(country_mixed.keys()):
        mixed_u = sorted(set(country_mixed[cc]))
        http_u = sorted(set(country_http.get(cc, [])))
        socks5_u = sorted(set(country_socks5.get(cc, [])))
        write_lines(COUNTRY_DIR / f"{cc}.txt", mixed_u)
        if http_u:
            write_lines(COUNTRY_DIR / "http" / f"{cc}.txt", http_u)
        if socks5_u:
            write_lines(COUNTRY_DIR / "socks5" / f"{cc}.txt", socks5_u)
        country_index[cc] = {"total": len(mixed_u), "http": len(http_u), "socks5": len(socks5_u)}
    write_json(COUNTRY_DIR / "index.json", {"updatedAt": now_iso, "countries": country_index})

    # --- Zone 2 (Renewed daily): data/type/ ---
    reset_dir(TYPE_DIR)
    by_type: dict[str, set[str]] = {
        "http": set(),
        "socks5": set(),
        "residential": set(),
        "mobile": set(),
        "corporate": set(),
    }
    for p in live_list:
        if p["http"]:
            by_type["http"].add(f"http://{p['dsn']}")
        if p["socks5"]:
            by_type["socks5"].add(f"socks5://{p['dsn']}")
        ip_t = p["ipType"].strip().lower()
        if ip_t in ("residential", "mobile", "corporate"):
            for u in p["uris"]:
                by_type[ip_t].add(u)

    type_index = {}
    for tname, uri_set in sorted(by_type.items()):
        sorted_uris = sorted(uri_set)
        write_lines(TYPE_DIR / f"{tname}.txt", sorted_uris)
        type_index[tname] = len(sorted_uris)
    write_json(TYPE_DIR / "index.json", {"updatedAt": now_iso, "types": type_index})

    # --- Zone 3 (Permanent, updated & deduplicated daily): data/archive/ ---
    live_master_file = ARCHIVE_DIR / "live-master.txt"
    live_master_set = load_canonical_set(live_master_file, keep_scheme=True)
    live_master_set.update(all_live_uris)
    live_master_sorted = sorted(live_master_set)
    write_lines(live_master_file, live_master_sorted)

    write_lines(DAILY_DIR / f"{today_utc}.txt", sorted(all_live_uris))
    daily_dates = sorted((f.stem for f in DAILY_DIR.glob("*.txt")), reverse=True)
    write_json(
        ARCHIVE_DIR / "index.json",
        {
            "updatedAt": now_iso,
            "date": today_utc,
            "upstreamArchivesPulled": len(archive_meta),
            "providersUniqueAdded": provider_counts,
            "rawPulled": raw_pulled,
            "uniquePulled": len(all_pulled_unique),
            "uniqueChecked": len(to_check),
            "stage1Live": len(stage1_live),
            "liveBeforeExitDedup": before_exit_dedup,
            "collapsedDuplicateExits": collapsed_exits,
            "droppedMissingExitIp": dropped_no_exit,
            "liveUniqueExits": len(live_list),
            "liveUris": len(all_live_uris),
            "masterArchiveTotal": len(master_sorted),
            "liveMasterTotal": len(live_master_sorted),
            "dailySnapshots": daily_dates,
            "batches": batch_reports,
        },
    )

    log(f"COMPLETE: live_unique_exits={len(live_list)} live_uris={len(all_live_uris)} countries={len(country_index)} types={type_index}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
