#!/usr/bin/env python3
"""
Self-hosted asyncio proxy aggregator, verifier, exitIp deduplicator, and GeoLite2 enricher.

  Verification Improvements (zero captive-portal / false-positive hits):
    - Multi-endpoint IP + HTTPS verification (never relies on a single flaky host like httpbin.org)
    - Strict global IPv4 validation via ipaddress (rejects private, loopback, multicast, error pages)
    - Confirms real exitIp + anonymity grading (elite / anonymous / transparent) via header echo
    - Checks SOCKS5 first (remote DNS via rdns=True), then HTTP, then SOCKS4

  Offline GeoIP & Network Enrichment (NO external rate-limited API fallback):
    - Uses ALL 3 MaxMind GeoLite2 .mmdb databases from https://github.com/6Kmfi6HP/maxmind:
        1. GeoLite2-City.mmdb    (country, city, region/subdivision, continent, lat/lon, timezone)
        2. GeoLite2-Country.mmdb (country & continent cross-check / missing-field fill)
        3. GeoLite2-ASN.mmdb     (ASN number + ISP / organization name)
    - Official cloud CIDR lists (AWS, GCP, Cloudflare) + ASN/org classification
      for accurate Residential / Mobile / Corporate tagging.

  Modes:
    - full (default hourly sync): pulls all sources + data/submissions/*.txt, checks async,
      deduplicates strictly by unique exitIp, enriches with all 3 GeoLite2 DBs, writes all zones.
    - merge_only (CUSTOM_PROXIES or --input): checks submitted proxies (any amount), enriches,
      merges live unique exits into existing data/live/live.json, and regenerates all zones.
"""

from __future__ import annotations

import argparse
import asyncio
import ipaddress
import json
import os
import random
import re
import shutil
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import aiohttp
import maxminddb
from aiohttp_socks import ProxyConnector

ARCHIVE_BASE = "https://checker.net"
IP_PORT_RE = re.compile(r"\b(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})\b")
IPV4_RE = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")

MAXMIND_BASE = os.getenv(
    "MAXMIND_BASE",
    "https://raw.githubusercontent.com/6Kmfi6HP/maxmind/main",
)
MMDB_FILES = {
    "city": "GeoLite2-City.mmdb",
    "country": "GeoLite2-Country.mmdb",
    "asn": "GeoLite2-ASN.mmdb",
}

CLOUD_CIDR_SOURCES = {
    "aws": ("https://ip-ranges.amazonaws.com/ip-ranges.json", "aws_json"),
    "gcp": ("https://www.gstatic.com/ipranges/cloud.json", "gcp_json"),
    "cloudflare": ("https://www.cloudflare.com/ips-v4", "lines"),
}

MOBILE_KEYWORDS = (
    "mobile", "cellular", "wireless", "telecom", "telekom", "vodafone", "t-mobile",
    "verizon", "at&t", "sprint", "orange", "telefonica", "movistar", "claro", "vivo",
    "telstra", "optus", "tpg", "singtel", "airtel", "jio", "reliance", "docomo",
    "softbank", "kddi", "rogers", "telus", "bell mobility", "o2 ", "ee limited",
    "three", "hutchison", "china mobile", "china unicom", "megafon", "mts", "beeline",
    "turkcell", "lycamobile", "boost", "cricket", "mint mobile", "lte", "4g", "5g", "gsm",
)

HOSTING_KEYWORDS = (
    "amazon", "aws", "google cloud", "google llc", "microsoft", "azure", "digitalocean",
    "linode", "akamai", "vultr", "choopa", "hetzner", "ovh", "scaleway", "contabo",
    "oracle", "alibaba", "tencent", "cloudflare", "fastly", "leaseweb", "psychz",
    "colocrossing", "quadranet", "hostinger", "bluehost", "godaddy", "rackspace",
    "softlayer", "ibm cloud", "upcloud", "kamatera", "ionos", "1&1", "strato",
    "hosting", "server", "datacenter", "data center", "cloud", "vps", "dedicated",
    "colocation", "colo ", "vpn", "proxy", "tor ", "mullvad", "nordvpn", "expressvpn",
    "surfshark", "m247", "datapacket", "cdn77", "cogent", "hurricane electric",
    "zenlayer", "frantech", "buyvm", "stark industries", "aeza", "pq hosting",
    "selectel", "timeweb", "hostwinds", "ramnode", "interserver", "namecheap",
    "shinjiru", "exoscale", "clever cloud", "fly.io", "render", "heroku", "netlify",
    "vercel", "equinix", "digital realty", "telx", "zayo",
)

PUBLIC_FEEDS: list[tuple[str, str, str, str]] = [
    ("monosans", "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/all.txt", "text", "auto"),
    ("maximilianfeix", "https://raw.githubusercontent.com/maximilianfeix/free-proxy-list/main/http.txt", "text", "http"),
    ("maximilianfeix", "https://raw.githubusercontent.com/maximilianfeix/free-proxy-list/main/socks4.txt", "text", "socks4"),
    ("maximilianfeix", "https://raw.githubusercontent.com/maximilianfeix/free-proxy-list/main/socks5.txt", "text", "socks5"),
    ("proxmint", "https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/http.txt", "text", "http"),
    ("proxmint", "https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/socks4.txt", "text", "socks4"),
    ("proxmint", "https://raw.githubusercontent.com/proxmint/free-proxy-list/main/proxies/socks5.txt", "text", "socks5"),
    ("proxio", "https://raw.githubusercontent.com/proxio-io/proxy-list/main/http.txt", "text", "http"),
    ("proxio", "https://raw.githubusercontent.com/proxio-io/proxy-list/main/socks4.txt", "text", "socks4"),
    ("proxio", "https://raw.githubusercontent.com/proxio-io/proxy-list/main/socks5.txt", "text", "socks5"),
    ("proxyscrape_gh", "https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/all/data.txt", "text", "auto"),
    ("proxyscrape_api", "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=ipport&format=text", "text", "auto"),
    ("proxyscrape_au", "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=text&country=au", "text", "auto"),
    ("vakhov", "https://vakhov.github.io/fresh-proxy-list/http.txt", "text", "http"),
    ("vakhov", "https://vakhov.github.io/fresh-proxy-list/socks4.txt", "text", "socks4"),
    ("vakhov", "https://vakhov.github.io/fresh-proxy-list/socks5.txt", "text", "socks5"),
    ("TheSpeedX", "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt", "text", "http"),
    ("TheSpeedX", "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks4.txt", "text", "socks4"),
    ("TheSpeedX", "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt", "text", "socks5"),
    ("proxifly", "https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/all/data.txt", "text", "auto"),
    ("thordata", "https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/http.txt", "text", "http"),
    ("thordata", "https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/socks4.txt", "text", "socks4"),
    ("thordata", "https://raw.githubusercontent.com/Thordata/awesome-free-proxy-list/main/proxies/socks5.txt", "text", "socks5"),
    ("openproxylist", "https://raw.githubusercontent.com/roosterkid/openproxylist/main/HTTPS_RAW.txt", "text", "http"),
    ("openproxylist", "https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS4_RAW.txt", "text", "socks4"),
    ("openproxylist", "https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS5_RAW.txt", "text", "socks5"),
    ("geonode", "https://proxylist.geonode.com/api/proxy-list?limit=500&page=1&sort_by=lastChecked&sort_type=desc", "json", "auto"),
    ("geonode", "https://proxylist.geonode.com/api/proxy-list?limit=500&page=2&sort_by=lastChecked&sort_type=desc", "json", "auto"),
    ("geonode_au", "https://proxylist.geonode.com/api/proxy-list?limit=200&page=1&country=AU&sort_by=lastChecked&sort_type=desc", "json", "auto"),
    ("iplocate", "https://raw.githubusercontent.com/iplocate/free-proxy-list/main/all-proxies.txt", "text", "auto"),
    ("komutan234", "https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/http.txt", "text", "http"),
    ("komutan234", "https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks4.txt", "text", "socks4"),
    ("komutan234", "https://raw.githubusercontent.com/komutan234/Proxy-List-Free/main/proxies/socks5.txt", "text", "socks5"),
    ("zloi_hideip", "https://raw.githubusercontent.com/zloi-user/hideip.me/master/http.txt", "text", "http"),
    ("zloi_hideip", "https://raw.githubusercontent.com/zloi-user/hideip.me/master/socks4.txt", "text", "socks4"),
    ("zloi_hideip", "https://raw.githubusercontent.com/zloi-user/hideip.me/master/socks5.txt", "text", "socks5"),
    ("sunny9577", "https://sunny9577.github.io/proxy-scraper/proxies.txt", "text", "auto"),
    ("mmpx12", "https://raw.githubusercontent.com/mmpx12/proxy-list/master/http.txt", "text", "http"),
    ("mmpx12", "https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks4.txt", "text", "socks4"),
    ("mmpx12", "https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks5.txt", "text", "socks5"),
    ("jetkai", "https://raw.githubusercontent.com/jetkai/proxy-list/main/online-proxies/txt/proxies.txt", "text", "auto"),
]

DATA_DIR = Path(os.getenv("DATA_DIR", "data"))
MMDB_DIR = Path(os.getenv("MMDB_DIR", ".mmdb"))
LIVE_DIR = DATA_DIR / "live"
COUNTRY_DIR = DATA_DIR / "country"
TYPE_DIR = DATA_DIR / "type"
ASN_DIR = DATA_DIR / "asn"
ARCHIVE_DIR = DATA_DIR / "archive"
DAILY_DIR = ARCHIVE_DIR / "daily"
SUBMISSIONS_DIR = DATA_DIR / "submissions"

CHECK_TIMEOUT = max(2.0, min(30.0, float(os.getenv("CHECK_TIMEOUT", "6") or "6")))
CONCURRENCY = max(20, min(1000, int(os.getenv("CONCURRENCY", "400") or "400")))
MAX_ARCHIVES = max(0, int(os.getenv("MAX_ARCHIVES", "0") or "0"))
MAX_PROXIES = max(0, int(os.getenv("MAX_PROXIES", "0") or "0"))
CHECK_MODE = os.getenv("CHECK_MODE", "full").strip().lower()
DEBUG = os.getenv("DEBUG", "1").strip().lower() not in ("0", "false", "no")

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

# Fast HTTPS probe pool (verifies real TLS/CONNECT tunneling + clean exit IP without flaky single-host bottlenecks)
HTTPS_IP_PROBES = [
    "https://api.ipify.org?format=json",
    "https://checkip.amazonaws.com",
    "https://icanhazip.com",
]
# Header-echo endpoints for accurate anonymity grading (elite / anonymous / transparent)
HEADER_ECHO_PROBES = [
    "http://httpbin.org/get",
    "https://httpbin.org/get",
]
LEAK_HEADERS = ("via", "x-forwarded-for", "forwarded", "x-real-ip", "proxy-connection", "x-proxy-id")
RUN_START = time.monotonic()


def log(msg: str, level: str = "INFO") -> None:
    if level == "DEBUG" and not DEBUG:
        return
    elapsed = time.monotonic() - RUN_START
    ts = datetime.now(timezone.utc).strftime("%H:%M:%S")
    print(f"[{ts} +{elapsed:6.1f}s] [{level}] {msg}", flush=True)


def is_valid_public_ipv4(ip: str) -> bool:
    try:
        addr = ipaddress.IPv4Address(ip.strip())
        return addr.is_global
    except ValueError:
        return False


def norm_proto(raw: str | None) -> str | None:
    if not raw:
        return None
    p = raw.lower().strip()
    if p in ("http", "https"):
        return "http"
    if p in ("socks4", "socks4a"):
        return "socks4"
    if p in ("socks5", "socks5h"):
        return "socks5"
    return None


def parse_proxy_line(line: str, default_proto: str = "auto") -> tuple[str, str | None] | None:
    s = line.strip()
    if not s or s.startswith("#"):
        return None
    proto = None
    m_scheme = re.match(r"^(https?|socks4a?|socks5h?)://(.+)$", s, re.I)
    if m_scheme:
        proto = norm_proto(m_scheme.group(1))
        s = m_scheme.group(2)
    m = IP_PORT_RE.search(s)
    if not m:
        return None
    ip, port_s = m.group(1), m.group(2)
    if not is_valid_public_ipv4(ip):
        return None
    port = int(port_s)
    if not (1 <= port <= 65535):
        return None
    if not proto and default_proto != "auto":
        proto = norm_proto(default_proto)
    return f"{ip}:{port}", proto


async def fetch_text(session: aiohttp.ClientSession, url: str, timeout: float = 15.0) -> str:
    try:
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=timeout)) as r:
            if r.status != 200:
                return ""
            return await r.text(errors="ignore")
    except Exception as e:
        log(f"Fetch failed {url}: {type(e).__name__}", "DEBUG")
        return ""


async def ensure_mmdb_files(session: aiohttp.ClientSession, max_age_hours: float = 24.0) -> dict[str, Path]:
    """Download all 3 GeoLite2 .mmdb databases from 6Kmfi6HP/maxmind if missing or stale."""
    MMDB_DIR.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    for key, fname in MMDB_FILES.items():
        dst = MMDB_DIR / fname
        need_dl = not dst.exists() or dst.stat().st_size < 100_000
        if not need_dl:
            age_h = (time.time() - dst.stat().st_mtime) / 3600.0
            if age_h >= max_age_hours:
                need_dl = True
        if need_dl:
            url = f"{MAXMIND_BASE.rstrip('/')}/{fname}"
            log(f"Downloading {fname} from {url} ...")
            tmp = dst.with_suffix(".mmdb.tmp")
            try:
                async with session.get(url, timeout=aiohttp.ClientTimeout(total=120)) as r:
                    if r.status != 200:
                        raise RuntimeError(f"HTTP {r.status} downloading {fname}")
                    with tmp.open("wb") as fh:
                        async for chunk in r.content.iter_chunked(1 << 16):
                            fh.write(chunk)
                tmp.replace(dst)
                log(f"Saved {fname} ({dst.stat().st_size / (1024 * 1024):.1f} MB)")
            except Exception as e:
                if tmp.exists():
                    tmp.unlink()
                if not dst.exists():
                    raise RuntimeError(f"Required GeoLite2 database {fname} unavailable: {e}") from e
                log(f"Using cached {fname} (download error: {e})", "WARN")
        paths[key] = dst
    return paths


async def load_cloud_cidrs(session: aiohttp.ClientSession) -> list[tuple[ipaddress.IPv4Network, str]]:
    """Fetch official public cloud IPv4 CIDR lists (AWS, GCP, Cloudflare) for accurate Corporate tagging."""
    networks: list[tuple[ipaddress.IPv4Network, str]] = []
    for provider, (url, kind) in CLOUD_CIDR_SOURCES.items():
        txt = await fetch_text(session, url, timeout=15.0)
        if not txt:
            continue
        added = 0
        try:
            if kind == "aws_json":
                for p in json.loads(txt).get("prefixes") or []:
                    cidr = p.get("ip_prefix")
                    if cidr:
                        networks.append((ipaddress.IPv4Network(cidr, strict=False), "AWS"))
                        added += 1
            elif kind == "gcp_json":
                for p in json.loads(txt).get("prefixes") or []:
                    cidr = p.get("ipv4Prefix")
                    if cidr:
                        networks.append((ipaddress.IPv4Network(cidr, strict=False), "GCP"))
                        added += 1
            elif kind == "lines":
                for line in txt.splitlines():
                    line = line.strip()
                    if line and not line.startswith("#") and ":" not in line:
                        networks.append((ipaddress.IPv4Network(line, strict=False), "Cloudflare"))
                        added += 1
        except Exception as e:
            log(f"Cloud CIDR parse error ({provider}): {e}", "DEBUG")
        log(f"Loaded {added} cloud CIDRs from {provider}", "DEBUG")
    return networks


class GeoLite2Enricher:
    """Offline enricher powered by all 3 MaxMind GeoLite2 .mmdb databases + official cloud CIDRs."""

    def __init__(self, mmdb_paths: dict[str, Path], cloud_cidrs: list[tuple[ipaddress.IPv4Network, str]]):
        self.city_reader = maxminddb.open_database(str(mmdb_paths["city"]))
        self.country_reader = maxminddb.open_database(str(mmdb_paths["country"]))
        self.asn_reader = maxminddb.open_database(str(mmdb_paths["asn"]))
        self._cidr_buckets: dict[int, list[tuple[ipaddress.IPv4Network, str]]] = defaultdict(list)
        for net, label in cloud_cidrs:
            first_oct = int(net.network_address) >> 24
            last_oct = int(net.broadcast_address) >> 24
            for oct_val in range(first_oct, last_oct + 1):
                self._cidr_buckets[oct_val].append((net, label))

    def db_build_info(self) -> dict[str, str]:
        out = {}
        for name, reader in (("city", self.city_reader), ("country", self.country_reader), ("asn", self.asn_reader)):
            epoch = reader.metadata().build_epoch
            out[name] = datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return out

    def close(self) -> None:
        self.city_reader.close()
        self.country_reader.close()
        self.asn_reader.close()

    def _cloud_match(self, ip: str) -> str:
        try:
            addr = ipaddress.IPv4Address(ip)
        except ValueError:
            return ""
        for net, label in self._cidr_buckets.get(int(addr) >> 24, ()):
            if addr in net:
                return label
        return ""

    def _classify_ip_type(self, ip: str, org: str) -> tuple[str, str]:
        cloud = self._cloud_match(ip)
        if cloud:
            return "Corporate", cloud
        low = org.lower()
        if any(k in low for k in MOBILE_KEYWORDS):
            return "Mobile", ""
        if any(k in low for k in HOSTING_KEYWORDS):
            return "Corporate", ""
        return "Residential", ""

    def lookup(self, ip: str) -> dict:
        city_rec = self.city_reader.get(ip) or {}
        country_rec = self.country_reader.get(ip) or {}
        asn_rec = self.asn_reader.get(ip) or {}

        c_node = city_rec.get("country") or country_rec.get("country") or {}
        reg_node = city_rec.get("registered_country") or country_rec.get("registered_country") or {}
        cont_node = city_rec.get("continent") or country_rec.get("continent") or {}
        city_node = city_rec.get("city") or {}
        loc_node = city_rec.get("location") or {}
        subs = city_rec.get("subdivisions") or []

        cc = str(c_node.get("iso_code") or reg_node.get("iso_code") or "").upper() or "UNKNOWN"
        country = str((c_node.get("names") or {}).get("en") or (reg_node.get("names") or {}).get("en") or "")
        continent = str(cont_node.get("code") or "")
        city = str((city_node.get("names") or {}).get("en") or "")
        region = str((subs[0].get("names") or {}).get("en") or "") if subs else ""
        lat = loc_node.get("latitude")
        lon = loc_node.get("longitude")
        tz = str(loc_node.get("time_zone") or "")

        asn_num = asn_rec.get("autonomous_system_number")
        asn_org = str(asn_rec.get("autonomous_system_organization") or "").strip()
        asn_str = f"AS{asn_num}" if asn_num else ""
        ip_type, cloud_provider = self._classify_ip_type(ip, asn_org)

        return {
            "countryCode": cc,
            "country": country,
            "continent": continent,
            "region": region,
            "city": city,
            "lat": round(lat, 3) if isinstance(lat, (int, float)) else None,
            "lon": round(lon, 3) if isinstance(lon, (int, float)) else None,
            "timezone": tz,
            "asn": asn_str,
            "isp": asn_org,
            "cloud": cloud_provider,
            "ipType": ip_type,
        }


def load_custom_candidates(
    candidates: dict[str, set[str]],
    provider_counts: dict[str, int],
    input_file: Path | None,
    custom_text: str,
) -> int:
    added_raw = 0

    def add_line(line: str, source: str) -> None:
        nonlocal added_raw
        parsed = parse_proxy_line(line, "auto")
        if not parsed:
            return
        added_raw += 1
        hp, proto = parsed
        if hp not in candidates:
            candidates[hp] = set()
            provider_counts[source] += 1
        if proto:
            candidates[hp].add(proto)

    if custom_text.strip():
        for ln in custom_text.splitlines():
            add_line(ln, "submitted")
    if input_file and input_file.exists():
        for ln in input_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            add_line(ln, "submitted")
    if SUBMISSIONS_DIR.exists():
        for f in sorted(SUBMISSIONS_DIR.glob("*.txt")):
            for ln in f.read_text(encoding="utf-8", errors="ignore").splitlines():
                add_line(ln, "submitted")

    if added_raw:
        log(f"Loaded {added_raw} submitted proxy line(s) for verification & auto-merge")
    return added_raw


async def pull_all_sources(
    session: aiohttp.ClientSession,
    candidates: dict[str, set[str]],
    provider_counts: dict[str, int],
) -> int:
    raw_total = 0

    def add_candidate(hp: str, proto: str | None, prov: str) -> None:
        if hp not in candidates:
            candidates[hp] = set()
            provider_counts[prov] += 1
        if proto:
            candidates[hp].add(proto)

    idx_txt = await fetch_text(session, f"{ARCHIVE_BASE}/v1/landing/archive", timeout=15.0)
    archive_dates: list[str] = []
    if idx_txt:
        try:
            items = json.loads(idx_txt).get("data", {}).get("items") or []
            archive_dates = [x["date"] for x in items if x.get("date") and int(x.get("proxyCount", 0)) > 0]
        except Exception:
            pass
    if MAX_ARCHIVES > 0:
        archive_dates = archive_dates[:MAX_ARCHIVES]
    log(f"Pulling {len(archive_dates)} archive date(s) + {len(PUBLIC_FEEDS)} public feeds...")

    async def pull_archive_day(dt: str) -> None:
        nonlocal raw_total
        txt = await fetch_text(session, f"{ARCHIVE_BASE}/v1/landing/archive/{dt}", timeout=20.0)
        if not txt:
            return
        try:
            plist = json.loads(txt).get("data", {}).get("proxyList") or []
            raw_total += len(plist)
            for item in plist:
                parsed = parse_proxy_line(str(item), "auto")
                if parsed:
                    add_candidate(parsed[0], parsed[1], "archive")
        except Exception:
            pass

    async def pull_public(feed: tuple[str, str, str, str]) -> None:
        nonlocal raw_total
        name, url, kind, def_proto = feed
        txt = await fetch_text(session, url, timeout=18.0)
        if not txt:
            return
        if kind == "json":
            try:
                rows = json.loads(txt).get("data") or []
                raw_total += len(rows)
                for row in rows:
                    ip = str(row.get("ip") or row.get("host") or "").strip()
                    port = str(row.get("port") or "").strip()
                    if not (ip and is_valid_public_ipv4(ip) and port.isdigit() and 1 <= int(port) <= 65535):
                        continue
                    protos = row.get("protocols") or [row.get("protocol") or "http"]
                    for pr in protos:
                        add_candidate(f"{ip}:{port}", norm_proto(str(pr)), name)
            except Exception:
                pass
        else:
            lines = txt.splitlines()
            raw_total += len(lines)
            for line in lines:
                parsed = parse_proxy_line(line, def_proto)
                if parsed:
                    add_candidate(parsed[0], parsed[1], name)

    sem = asyncio.Semaphore(16)

    async def bounded(coro):
        async with sem:
            await coro

    await asyncio.gather(*([bounded(pull_archive_day(d)) for d in archive_dates] + [bounded(pull_public(f)) for f in PUBLIC_FEEDS]))
    log(f"Pull complete: raw={raw_total}, unique_host_ports={len(candidates)}, providers={len(provider_counts)}")
    return raw_total


def extract_valid_public_ip(data: dict | str) -> str:
    """Strictly extract and validate a public IPv4 address (ignores private IPs & garbage pages)."""
    if isinstance(data, dict):
        for k in ("origin", "ip", "query"):
            val = data.get(k)
            if isinstance(val, str):
                for candidate in reversed(IPV4_RE.findall(val)):
                    if is_valid_public_ipv4(candidate):
                        return candidate
    elif isinstance(data, str):
        text = data.strip()
        if len(text) <= 80:
            for candidate in reversed(IPV4_RE.findall(text)):
                if is_valid_public_ipv4(candidate):
                    return candidate
    return ""


def grade_anonymity(headers: dict | None, runner_ip: str) -> str:
    if not isinstance(headers, dict):
        return "anonymous"
    low = {str(k).lower(): str(v) for k, v in headers.items()}
    leaked = False
    for k in LEAK_HEADERS:
        v = low.get(k)
        if not v:
            continue
        leaked = True
        if runner_ip and runner_ip in v:
            return "transparent"
    return "anonymous" if leaked else "elite"


async def probe_single(host_port: str, proto: str, timeout_s: float, runner_ip: str) -> dict | None:
    """Two-step verification:
      1) Verify real HTTPS/TLS tunneling + valid public exitIp (rejects captive portals & dead CONNECT proxies).
      2) Best-effort anonymity header check (only on live proxies so header echo hosts stay fast).
    """
    proxy_url = f"{proto}://{host_port}"
    t0 = time.monotonic()
    connector = None
    try:
        connector = ProxyConnector.from_url(proxy_url, rdns=(proto == "socks5"))
        timeout = aiohttp.ClientTimeout(total=timeout_s, connect=min(timeout_s, 4.0))
        async with aiohttp.ClientSession(connector=connector, timeout=timeout, headers={"User-Agent": UA}) as sess:
            exit_ip = ""
            # Rotate HTTPS probes so no single endpoint is overloaded
            probes = HTTPS_IP_PROBES[:]
            random.shuffle(probes)
            for url in probes:
                try:
                    async with sess.get(url, ssl=True) as resp:
                        if resp.status != 200:
                            continue
                        raw = (await resp.text(errors="ignore")).strip()
                        try:
                            data = json.loads(raw)
                        except Exception:
                            data = raw
                        ip = extract_valid_public_ip(data)
                        if ip:
                            exit_ip = ip
                            break
                except Exception:
                    continue

            if not exit_ip:
                return None

            ms = round((time.monotonic() - t0) * 1000)

            # Reject transparent self-echo (proxy leaked runner's real IP as exit IP)
            if runner_ip and exit_ip == runner_ip:
                return None

            # Stage-2 anonymity grade (best-effort; short timeout so it doesn't stall workers)
            anon = "anonymous"
            for echo_url in HEADER_ECHO_PROBES:
                try:
                    async with sess.get(echo_url, timeout=aiohttp.ClientTimeout(total=min(3.5, timeout_s)), ssl=False) as resp:
                        if resp.status != 200:
                            continue
                        data = await resp.json(content_type=None)
                        if isinstance(data, dict) and isinstance(data.get("headers"), dict):
                            anon = grade_anonymity(data["headers"], runner_ip)
                            break
                except Exception:
                    continue

            return {
                "dsn": host_port,
                "proto": proto,
                "uri": f"{proto}://{host_port}",
                "exitIp": exit_ip,
                "anonymity": anon,
                "latencyMs": ms,
            }
    except Exception:
        return None
    finally:
        if connector and not connector.closed:
            await connector.close()
    return None


async def verify_all(candidates: dict[str, set[str]], runner_ip: str) -> list[dict]:
    items = list(candidates.items())
    if MAX_PROXIES > 0:
        items = items[:MAX_PROXIES]
    if not items:
        return []

    total = len(items)
    log(f"Self-checking {total} unique proxies (concurrency={CONCURRENCY}, timeout={CHECK_TIMEOUT}s)...")
    sem = asyncio.Semaphore(CONCURRENCY)
    results: list[dict] = []
    done = 0
    last_log = time.monotonic()

    async def worker(hp: str, hint_protos: set[str]) -> None:
        nonlocal done, last_log
        # Prefer SOCKS5 first (remote DNS, cleaner tunneling), then HTTP, then SOCKS4
        protos = [p for p in ("socks5", "http", "socks4") if p in hint_protos] if hint_protos else ["socks5", "http", "socks4"]
        async with sem:
            for pr in protos:
                hit = await probe_single(hp, pr, CHECK_TIMEOUT, runner_ip)
                if hit:
                    results.append(hit)
                    break
        done += 1
        now = time.monotonic()
        if (now - last_log) >= 10.0 or done == total:
            log(f"Progress: checked={done}/{total} ({round(done * 100 / max(1, total))}%) live={len(results)}")
            last_log = now

    await asyncio.gather(*(worker(hp, pr) for hp, pr in items))
    return results


def deduplicate_strict_exit_ip(records: list[dict]) -> tuple[list[dict], int]:
    anon_rank = {"elite": 3, "anonymous": 2, "transparent": 1}
    best: dict[str, dict] = {}
    for rec in records:
        exit_ip = rec.get("exitIp") or ""
        if not exit_ip:
            continue
        key_rank = (anon_rank.get(rec.get("anonymity", ""), 0), -(rec.get("latencyMs") or 999999))
        prev = best.get(exit_ip)
        if prev is None:
            best[exit_ip] = rec
            continue
        prev_rank = (anon_rank.get(prev.get("anonymity", ""), 0), -(prev.get("latencyMs") or 999999))
        if key_rank > prev_rank:
            best[exit_ip] = rec
    return list(best.values()), len(records) - len(best)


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


def load_set(path: Path) -> set[str]:
    if not path.exists():
        return set()
    return {line.strip().lower() for line in path.read_text(encoding="utf-8").splitlines() if line.strip() and not line.startswith("#")}


def load_existing_live() -> list[dict]:
    p = LIVE_DIR / "live.json"
    if not p.exists():
        return []
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def build_stats_and_asn(live_list: list[dict], db_builds: dict[str, str], now_iso: str) -> tuple[dict, list[dict]]:
    proto_counts = Counter(r.get("proto", "http") for r in live_list)
    type_counts = Counter(r.get("ipType", "Unknown") for r in live_list)
    anon_counts = Counter(r.get("anonymity", "anonymous") for r in live_list)
    country_counts = Counter(r.get("countryCode", "UNKNOWN") for r in live_list if r.get("countryCode") and r["countryCode"] != "UNKNOWN")
    country_names = {r["countryCode"]: r.get("country") or r["countryCode"] for r in live_list if r.get("countryCode")}
    city_counts = Counter(
        f"{r['city']}, {r['countryCode']}"
        for r in live_list
        if r.get("city") and r.get("countryCode") and r["countryCode"] != "UNKNOWN"
    )

    asn_buckets: dict[str, dict] = {}
    for r in live_list:
        asn = r.get("asn") or ""
        if not asn:
            continue
        b = asn_buckets.get(asn)
        if b is None:
            b = {"asn": asn, "isp": r.get("isp") or "", "ipType": r.get("ipType") or "Unknown", "count": 0, "countries": Counter(), "_latSum": 0}
            asn_buckets[asn] = b
        b["count"] += 1
        b["_latSum"] += r.get("latencyMs") or 0
        if r.get("countryCode") and r["countryCode"] != "UNKNOWN":
            b["countries"][r["countryCode"]] += 1

    top_asns = [
        {
            "asn": b["asn"],
            "isp": b["isp"],
            "ipType": b["ipType"],
            "count": b["count"],
            "avgLatencyMs": round(b["_latSum"] / max(1, b["count"])),
            "countries": dict(b["countries"].most_common(5)),
        }
        for b in sorted(asn_buckets.values(), key=lambda x: (-x["count"], x["asn"]))[:100]
    ]

    stats = {
        "updatedAt": now_iso,
        "liveUniqueExits": len(live_list),
        "geoDatabases": db_builds,
        "protocols": dict(sorted(proto_counts.items())),
        "ipTypes": dict(sorted(type_counts.items())),
        "anonymity": dict(sorted(anon_counts.items())),
        "countriesCount": len(country_counts),
        "topCountries": [{"code": cc, "name": country_names.get(cc, cc), "count": cnt} for cc, cnt in country_counts.most_common(20)],
        "topCities": [{"city": c, "count": cnt} for c, cnt in city_counts.most_common(15)],
        "topAsns": top_asns[:15],
    }
    return stats, top_asns


async def async_main(args: argparse.Namespace) -> int:
    today_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    now_iso = datetime.now(timezone.utc).isoformat()
    mode = (args.mode or CHECK_MODE or "full").lower()
    input_path = Path(args.input) if args.input else None
    custom_text = os.getenv("CUSTOM_PROXIES", "")

    log(f"Config: mode={mode} CONCURRENCY={CONCURRENCY} TIMEOUT={CHECK_TIMEOUT}s MAX_ARCHIVES={MAX_ARCHIVES} MAX_PROXIES={MAX_PROXIES}")

    candidates: dict[str, set[str]] = {}
    provider_counts: dict[str, int] = defaultdict(int)
    raw_pulled = 0

    async with aiohttp.ClientSession(headers={"User-Agent": UA}) as session:
        mmdb_paths = await ensure_mmdb_files(session)
        cloud_cidrs = await load_cloud_cidrs(session)
        enricher = GeoLite2Enricher(mmdb_paths, cloud_cidrs)
        db_builds = enricher.db_build_info()
        log(f"Loaded all 3 GeoLite2 databases: {db_builds}")

        runner_ip_txt = await fetch_text(session, "https://api.ipify.org?format=json", timeout=8.0)
        runner_ip = extract_valid_public_ip(json.loads(runner_ip_txt)) if runner_ip_txt else ""
        log(f"Runner exit IP: {runner_ip or 'unknown'}", "DEBUG")

        raw_pulled += load_custom_candidates(candidates, provider_counts, input_path, custom_text)
        if mode != "merge_only":
            raw_pulled += await pull_all_sources(session, candidates, provider_counts)
        elif not candidates:
            log("No submitted proxies found in merge_only mode; exiting cleanly.")
            enricher.close()
            return 0

    ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    DAILY_DIR.mkdir(parents=True, exist_ok=True)
    master_file = ARCHIVE_DIR / "master.txt"
    master_set = load_set(master_file)
    before_master = len(master_set)
    master_set.update(candidates.keys())
    master_sorted = sorted(master_set)
    write_lines(master_file, master_sorted)
    log(f"Master archive updated: {before_master} -> {len(master_sorted)} (+{len(master_sorted) - before_master} new)")

    live_raw = await verify_all(candidates, runner_ip)
    for rec in live_raw:
        rec["checkedAt"] = now_iso

    combined = (load_existing_live() + live_raw) if mode == "merge_only" else live_raw
    unique_live, collapsed_exits = deduplicate_strict_exit_ip(combined)
    log(f"Strict exitIp dedup: {len(combined)} -> {len(unique_live)} unique exit IPs (-{collapsed_exits} duplicates)")

    for rec in unique_live:
        rec.update(enricher.lookup(rec["exitIp"]))
    enricher.close()

    anon_order = {"elite": 0, "anonymous": 1, "transparent": 2}
    live_list = sorted(
        unique_live,
        key=lambda x: (anon_order.get(x.get("anonymity", ""), 3), x.get("latencyMs") or 999999, x["dsn"]),
    )

    all_live_uris = [r["uri"] for r in live_list]
    elite_uris = [r["uri"] for r in live_list if r.get("anonymity") == "elite"]
    fastest_uris = [r["uri"] for r in sorted(live_list, key=lambda x: x.get("latencyMs") or 999999)[:100]]
    stats_obj, top_asns = build_stats_and_asn(live_list, db_builds, now_iso)

    reset_dir(LIVE_DIR)
    write_lines(LIVE_DIR / "all.txt", all_live_uris)
    write_lines(LIVE_DIR / "plain.txt", [r["dsn"] for r in live_list])
    write_lines(LIVE_DIR / "elite.txt", elite_uris)
    write_lines(LIVE_DIR / "fastest.txt", fastest_uris)
    write_json(LIVE_DIR / "live.json", live_list)
    write_json(LIVE_DIR / "stats.json", stats_obj)

    reset_dir(ASN_DIR)
    write_json(ASN_DIR / "top.json", {"updatedAt": now_iso, "asns": top_asns})

    reset_dir(COUNTRY_DIR)
    c_mixed: dict[str, list[str]] = defaultdict(list)
    c_proto: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    for r in live_list:
        cc = re.sub(r"[^A-Z0-9_-]", "", r["countryCode"]) or "UNKNOWN"
        c_mixed[cc].append(r["uri"])
        c_proto[cc][r["proto"]].append(r["uri"])

    country_index = {}
    for cc in sorted(c_mixed.keys()):
        mixed_u = sorted(set(c_mixed[cc]))
        write_lines(COUNTRY_DIR / f"{cc}.txt", mixed_u)
        counts = {"total": len(mixed_u)}
        for pr in ("http", "socks4", "socks5"):
            pu = sorted(set(c_proto[cc].get(pr, [])))
            counts[pr] = len(pu)
            if pu:
                write_lines(COUNTRY_DIR / pr / f"{cc}.txt", pu)
        country_index[cc] = counts
    write_json(COUNTRY_DIR / "index.json", {"updatedAt": now_iso, "countries": country_index})

    reset_dir(TYPE_DIR)
    by_type: dict[str, set[str]] = {"http": set(), "socks4": set(), "socks5": set(), "residential": set(), "mobile": set(), "corporate": set()}
    for r in live_list:
        if r["proto"] in by_type:
            by_type[r["proto"]].add(r["uri"])
        ip_t = r["ipType"].strip().lower()
        if ip_t in ("residential", "mobile", "corporate"):
            by_type[ip_t].add(r["uri"])

    type_index = {}
    for tname, uri_set in sorted(by_type.items()):
        sorted_uris = sorted(uri_set)
        write_lines(TYPE_DIR / f"{tname}.txt", sorted_uris)
        type_index[tname] = len(sorted_uris)
    write_json(TYPE_DIR / "index.json", {"updatedAt": now_iso, "types": type_index})

    live_master_file = ARCHIVE_DIR / "live-master.txt"
    live_master_set = load_set(live_master_file)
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
            "geoDatabases": db_builds,
            "providersUniqueAdded": dict(sorted(provider_counts.items())),
            "rawPulled": raw_pulled,
            "uniquePulled": len(candidates),
            "liveBeforeExitDedup": len(combined),
            "collapsedDuplicateExits": collapsed_exits,
            "liveUniqueExits": len(live_list),
            "eliteCount": len(elite_uris),
            "fastestCount": len(fastest_uris),
            "masterArchiveTotal": len(master_sorted),
            "liveMasterTotal": len(live_master_sorted),
            "dailySnapshots": daily_dates,
        },
    )

    log(f"COMPLETE: live_unique_exits={len(live_list)} elite={len(elite_uris)} countries={len(country_index)} asns={len(top_asns)} types={type_index}")
    return 0


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="Async proxy verifier with offline GeoLite2 (.mmdb) enrichment")
    ap.add_argument("--input", help="Path to a text file of custom proxies to check & auto-add")
    ap.add_argument("--mode", choices=["full", "merge_only"], default=None)
    return ap.parse_args()


def main() -> int:
    return asyncio.run(async_main(parse_args()))


if __name__ == "__main__":
    raise SystemExit(main())
