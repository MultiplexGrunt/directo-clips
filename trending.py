#!/usr/bin/env python3
"""Directo Clips: actualiza la lista de videos virales (web/trending.json).

Ruta principal: llave GRATUITA de YouTube Data API (secreto YT_API_KEY,
cuota libre 10.000 unidades/dia; cada corrida gasta 5 unidades: 1 por
region). Pide mostPopular por region (US, MX, ES, BR, GB), fusiona por
vistas y escribe el top. Sin llave, intenta leer las tendencias con
yt-dlp (OJO: YouTube elimino la pagina de tendencias en 2025, asi que
hoy eso devuelve 0 videos) y, si nada funciona, escribe la lista vacia
con una nota: la app muestra entonces "aun no hay datos".

Salida (web/trending.json, la app lo lee en /trending.json):
  {"generated_at": "...", "source": "youtube-api|youtube-trending|none",
   "videos": [{"id","title","channel","views","thumbnail","url"}], "note": "..."}
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

CANDIDATES = [
    "https://www.youtube.com/feed/trending",
    "https://www.youtube.com/trending",
    "https://www.youtube.com/feed/explore",
]

API_REGIONS = ["US", "MX", "ES", "BR", "GB"]
API_URL = "https://www.googleapis.com/youtube/v3/videos"

NOTE_NO_SOURCE = (
    "YouTube ya no publica la pagina de tendencias que yt-dlp podia leer; "
    "para llenar esta lista hace falta una llave gratuita de YouTube Data "
    "API (mostPopular por region). Mientras tanto, pega cualquier link de "
    "YouTube en el formulario de abajo."
)


def fetch_api(key, per_region=10):
    """mostPopular por region con YouTube Data API v3 (1 unidad por region)."""
    videos = []
    for region in API_REGIONS:
        qs = urllib.parse.urlencode({
            "part": "snippet,statistics",
            "chart": "mostPopular",
            "regionCode": region,
            "maxResults": per_region,
            "key": key,
        })
        req = urllib.request.Request(
            f"{API_URL}?{qs}",
            headers={"User-Agent": "directo-clips/2.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = json.load(resp)
        except Exception as e:  # noqa: BLE001 - best-effort, se registra y sigue
            print(f"API YouTube {region}: fallo ({e})", flush=True)
            continue
        got = 0
        for item in data.get("items", []):
            vid = item.get("id")
            if not vid:
                continue
            sn = item.get("snippet", {})
            st = item.get("statistics", {})
            thumbs = sn.get("thumbnails", {})
            thumb = (thumbs.get("medium") or thumbs.get("default") or {}).get("url", "")
            try:
                views = int(st.get("viewCount") or 0)
            except (TypeError, ValueError):
                views = 0
            videos.append({
                "id": vid,
                "title": sn.get("title") or "Video de YouTube",
                "channel": sn.get("channelTitle") or "",
                "views": views,
                "thumbnail": thumb,
                "url": f"https://www.youtube.com/watch?v={vid}",
            })
            got += 1
        print(f"API YouTube {region}: {got} videos", flush=True)
    return videos


def fetch_flat(url, limit=50):
    """Lee una playlist/tab de YouTube con yt-dlp en modo plano."""
    cmd = ["yt-dlp", "--flat-playlist", "--dump-json",
           "--playlist-end", str(limit), "--no-warnings", url]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    videos = []
    for line in (r.stdout or "").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            d = json.loads(line)
        except json.JSONDecodeError:
            continue
        vid = d.get("id")
        if not vid:
            continue
        videos.append({
            "id": vid,
            "title": d.get("title") or "Video de YouTube",
            "channel": d.get("uploader") or d.get("channel") or "",
            "views": d.get("view_count") or 0,
            "thumbnail": (d.get("thumbnails") or [{}])[-1].get("url", ""),
            "url": f"https://www.youtube.com/watch?v={vid}",
        })
    return videos


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="web/trending.json")
    ap.add_argument("--limit", type=int, default=50)
    args = ap.parse_args()

    videos = []
    source = "none"

    api_key = os.environ.get("YT_API_KEY", "").strip()
    if api_key:
        try:
            videos = fetch_api(api_key)
        except Exception as e:  # noqa: BLE001 - best-effort, se registra y sigue
            print(f"API YouTube: fallo ({e})", flush=True)
            videos = []
        if videos:
            source = "youtube-api"
            print(f"API YouTube OK: {len(videos)} videos en total", flush=True)

    if not videos:
        for url in CANDIDATES:
            try:
                videos = fetch_flat(url, args.limit)
            except Exception as e:  # noqa: BLE001 - best-effort, se registra y sigue
                print(f"Tendencias {url}: fallo ({e})", flush=True)
                continue
            if videos:
                source = "youtube-trending"
                print(f"Tendencias OK desde {url}: {len(videos)} videos", flush=True)
                break
            print(f"Tendencias {url}: 0 videos", flush=True)

    # ordena por vistas y quita duplicados por id
    seen = set()
    uniq = []
    for v in sorted(videos, key=lambda x: x.get("views") or 0, reverse=True):
        if v["id"] in seen:
            continue
        seen.add(v["id"])
        uniq.append(v)

    data = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": source,
        "videos": uniq[: args.limit],
        "note": "" if uniq else NOTE_NO_SOURCE,
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print(f"Escrito {args.out}: {len(data['videos'])} videos "
          f"(fuente: {source})", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
