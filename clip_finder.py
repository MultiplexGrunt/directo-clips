#!/usr/bin/env python3
"""Directo Clips: saca los mejores momentos de un video largo de YouTube.

Dos modos:
  1. --url URL : descarga el video de YouTube y lo analiza (modo original;
     el bloqueo SABR-only de dic 2026 ya no se da en esta VM desde
     2026-12-07: yt-dlp 2026.10.26 descarga con selectores de formato con
     fallback; Drive queda como respaldo en fetch_video.py).
  2. --file VIDEO --metrics METRICS.json [--url URL] : usa un archivo de
     video ya descargado (p. ej. de YouTube con fetch_video.py, o el que
     Oscar subio a su Drive) y las metricas del video en YouTube
     pre-obtenidas con
     `yt-dlp --skip-download --dump-json --write-comments URL`
     (heatmap, comentarios, capitulos). Si no hay metricas, se usa solo
     la energia del audio. Este es el modo del pivote 2026-12-02: YouTube
     ya no entrega el video, solo las metricas.

Senales que combina (en orden de peso):
  1. El heatmap de YouTube ("Mas reproducido") que expone yt-dlp.
  2. La energia del audio por segundo (picos = aplausos, coros que explotan,
     solos). Es la senal principal en conciertos, donde no hay dialogo.
  3. Comentarios con timestamps (ej. "el solo del 2:34").
  4. Capitulos del video: un buen corte cae cerca del inicio de un tema.

Salida: out/clip_01.mp4 ... (vertical 1080x1920, listos para Reels),
out/thumb_01.jpg ... y out/momentos.json con el ranking.
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
import time

YTDLP = ["yt-dlp"]
# El bloqueo de bot de YouTube afecta distinto a cada cliente: se prueban
# varios (web, Android, TV, iOS, web_embedded, mweb) hasta que uno pase.
# Nota: el servidor de PO tokens (bgutil) se probó el 2026-12-01 y YouTube
# siguió bloqueando igual, así que ya no se depende de él.


def sh(cmd, timeout=None):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def ytdlp(args, timeout=None):
    """yt-dlp con reintentos: se prueban varios clientes de YouTube porque el
    bloqueo de bot no afecta igual a todos; los de TV/iOS a veces pasan sin
    inicio de sesión. Si existe cookies.txt (de las cookies de YouTube de
    Oscar, guardadas como secreto YT_COOKIES del repo), se usa en todos los
    intentos: es como entrar con su sesión y YouTube no marca bot."""
    base = YTDLP + (["--cookies", "cookies.txt"]
                    if os.path.exists("cookies.txt") else [])
    attempts = [["--extractor-args", f"youtube:player_client={c}"]
                for c in ("web", "android", "tv", "ios", "web_embedded", "mweb")]
    last = None
    for i, extra in enumerate(attempts):
        r = sh(base + extra + args, timeout=timeout)
        if r.returncode == 0:
            return r
        last = r
        err = (r.stderr or "").lower()
        if ("bot" in err or "sign in" in err or "not available" in err
                or "reload" in err):
            print(f"Intento {i + 1} fallo; esperando 15 s y reintentando...",
                  flush=True)
            time.sleep(15)
            continue
        return r
    return last


def fmt_hms(s):
    s = int(round(s))
    h, s = divmod(s, 3600)
    m, s = divmod(s, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def fmt_ass_time(s):
    s = max(0.0, s)
    h = int(s // 3600)
    m = int((s % 3600) // 60)
    sec = s % 60
    return f"{h}:{m:02d}:{sec:05.2f}"


def get_info(url):
    r = ytdlp(["--dump-json", "--no-download", url], timeout=300)
    if r.returncode != 0:
        raise SystemExit("yt-dlp no pudo leer el video: " + r.stderr.strip()[-500:])
    return json.loads(r.stdout)


def download_video(url, out_path):
    """Descarga con yt-dlp probando varios selectores de formato en orden.
    El generico bv+ba a veces no encuentra formato (sin runtime JS faltan
    algunos); 134+140 esta verificado el 2026-12-07 en esta VM."""
    print("Descargando video (max 720p)...", flush=True)
    selectors = ("bv[height<=720]+ba/b[height<=720]",
                 "134+140",
                 "best[height<=720]/best")
    last_err = ""
    for sel in selectors:
        r = ytdlp(["-f", sel, "--merge-output-format", "mp4",
                   "-o", out_path, url], timeout=3600)
        if (r.returncode == 0 and os.path.exists(out_path)
                and os.path.getsize(out_path) > 0):
            print(f"Video descargado con formato {sel}:",
                  os.path.getsize(out_path), "bytes", flush=True)
            return
        last_err = (r.stderr or "").strip()[-500:]
        print(f"Selector {sel} fallo; probando siguiente...", flush=True)
    raise SystemExit("No se pudo descargar el video: " + last_err)


def download_subs(url, out_base):
    """Baja subtitulos automaticos (en/es) si existen. Devuelve la ruta .vtt o None."""
    r = ytdlp(["--write-auto-subs", "--sub-langs", "en,es",
               "--sub-format", "vtt", "--skip-download",
               "-o", out_base, url], timeout=300)
    for lang in ("en", "es"):
        for cand in (f"{out_base}.{lang}.vtt",):
            if os.path.exists(cand):
                print("Subtitulos encontrados:", cand, flush=True)
                return cand
    print("Sin subtitulos automaticos.", flush=True)
    return None


def loudness_per_second(video_path, workdir):
    """RMS por segundo (dB) con ffmpeg astats. Devuelve lista de dB por segundo."""
    wav = os.path.join(workdir, "audio.wav")
    r = sh(["ffmpeg", "-y", "-v", "error", "-i", video_path,
            "-vn", "-ac", "1", "-ar", "16000", wav], timeout=1200)
    if r.returncode != 0:
        print("Aviso: no se pudo extraer el audio, la senal de volumen queda vacia.",
              flush=True)
        return []
    r = sh(["ffmpeg", "-v", "info", "-i", wav, "-af",
            "astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level",
            "-f", "null", "-"], timeout=1800)
    per_sec = {}
    # ametadata imprime pts_time y RMS_level a veces en la misma linea y a veces
    # en lineas seguidas: se lleva el ultimo pts_time visto.
    pat_t = re.compile(r"pts_time:([0-9.]+)")
    pat_v = re.compile(r"RMS_level=(-inf|-?[0-9.]+)")
    last_t = None
    for line in (r.stderr + r.stdout).splitlines():
        m = pat_t.search(line)
        if m:
            last_t = float(m.group(1))
        m = pat_v.search(line)
        if m and last_t is not None:
            v = m.group(1)
            db = -80.0 if v == "-inf" else float(v)
            sec = int(last_t)
            per_sec.setdefault(sec, []).append(db)
    if not per_sec:
        return []
    n = max(per_sec) + 1
    out = []
    for i in range(n):
        vals = per_sec.get(i)
        if not vals:
            out.append(-80.0)
        else:
            lin = sum(10 ** (v / 20.0) for v in vals) / len(vals)
            out.append(20 * math.log10(lin) if lin > 0 else -80.0)
    print(f"Curva de volumen: {n} segundos.", flush=True)
    return out


def comment_buckets(comments, duration):
    """Cuenta menciones de timestamps en comentarios. Devuelve dict bucket(30s)->conteo."""
    pat = re.compile(r"(?:(\d+):)?(\d{1,2}):(\d{2})\b")
    buckets = {}
    for c in comments or []:
        text = c.get("text") or ""
        seen = set()
        for m in pat.finditer(text):
            h = int(m.group(1) or 0)
            mm = int(m.group(2))
            ss = int(m.group(3))
            if mm >= 60 or ss >= 60:
                continue
            t = h * 3600 + mm * 60 + ss
            if t >= duration:
                continue
            b = int(t // 30)
            if b not in seen:
                buckets[b] = buckets.get(b, 0) + 1
                seen.add(b)
    return buckets


def comment_density(url, duration):
    """Cuenta menciones de timestamps en comentarios. Devuelve dict bucket(30s)->conteo."""
    try:
        r = ytdlp(["--write-comments", "--skip-download",
                   "--extractor-args", "youtube:max_comments=300",
                   "--dump-json", "--no-download", url], timeout=600)
        if r.returncode != 0:
            return {}
        info = json.loads(r.stdout)
    except Exception as e:  # noqa: BLE001 - los comentarios son una senal opcional
        print("Aviso: no se pudieron leer comentarios:", e, flush=True)
        return {}
    comments = info.get("comments") or []
    print(f"Comentarios leidos: {len(comments)}", flush=True)
    return comment_buckets(comments, duration)


def ffprobe_duration(video_path):
    """Duracion en segundos de un archivo local (ffprobe)."""
    r = sh(["ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", video_path],
           timeout=120)
    try:
        return float((r.stdout or "").strip())
    except ValueError:
        return 0.0


def heat_in_window(heatmap, start, end):
    """Valor medio del heatmap en [start, end], ponderado por solape."""
    if not heatmap:
        return 0.0
    total = 0.0
    weight = 0.0
    for m in heatmap:
        ms, me = float(m["start_time"]), float(m["end_time"])
        ov = max(0.0, min(end, me) - max(start, ms))
        if ov > 0:
            total += float(m.get("value", 0.0)) * ov
            weight += ov
    return total / weight if weight else 0.0


def norm(values):
    """Normaliza 0..1 por el percentil 95 (robusto a picos extremos)."""
    if not values:
        return values
    s = sorted(values)
    p95 = s[int(len(s) * 0.95)] or 1.0
    return [min(1.0, v / p95) for v in values]


def vtt_to_ass(vtt_path, start, end, ass_path):
    """Convierte el tramo [start, end] de un VTT a ASS 1080x1920."""
    text = open(vtt_path, encoding="utf-8", errors="ignore").read()
    pat = re.compile(
        r"(?:(\d+):)?(\d+):(\d+)[.,](\d+)\s+-->\s+(?:(\d+):)?(\d+):(\d+)[.,](\d+)\n(.*?)(?=\n\n|\Z)",
        re.S)
    lines = []
    for m in pat.finditer(text):
        t0 = int(m.group(1) or 0) * 3600 + int(m.group(2)) * 60 + int(m.group(3)) + int(m.group(4)) / 1000
        t1 = int(m.group(5) or 0) * 3600 + int(m.group(6)) * 60 + int(m.group(7)) + int(m.group(8)) / 1000
        if t1 < start or t0 > end:
            continue
        body = m.group(9).strip()
        body = re.sub(r"<[^>]+>", "", body)  # quita etiquetas <c>, <i>...
        body = " ".join(body.splitlines()).strip()
        if not body:
            continue
        a0 = max(0.0, t0 - start)
        a1 = max(0.0, t1 - start)
        body = body.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
        lines.append(
            f"Dialogue: 0,{fmt_ass_time(a0)},{fmt_ass_time(a1)},Default,,0,0,0,,{body}")
    if not lines:
        return None
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,52,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2.5,0,2,60,60,150,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    with open(ass_path, "w", encoding="utf-8") as f:
        f.write(header + "\n".join(lines) + "\n")
    return ass_path


def cut_clip(video_path, start, length, out_path, ass_path=None):
    vf = "crop=ih*9/16:ih,scale=1080:1920"
    if ass_path:
        vf += f",subtitles='{ass_path}'"
    cmd = ["ffmpeg", "-y", "-v", "error",
           "-ss", str(start), "-i", video_path, "-t", str(length),
           "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
           "-c:a", "aac", "-b:a", "128k", out_path]
    r = sh(cmd, timeout=1200)
    if r.returncode != 0:
        raise SystemExit(f"ffmpeg fallo cortando {out_path}: {r.stderr[-300:]}")


def thumb(video_path, at, out_path):
    sh(["ffmpeg", "-y", "-v", "error", "-ss", str(at), "-i", video_path,
        "-frames:v", "1", "-vf", "crop=ih*9/16:ih,scale=540:960", out_path],
       timeout=300)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", help="URL del video de YouTube (modo descarga)")
    ap.add_argument("--file", help="Archivo de video local (modo pivote)")
    ap.add_argument("--metrics",
                    help="JSON con las metricas de YouTube (dump-json de "
                         "yt-dlp: heatmap, comentarios, capitulos)")
    ap.add_argument("--clips", type=int, default=5)
    ap.add_argument("--length", type=int, default=30)
    ap.add_argument("--out", default="out")
    args = ap.parse_args()
    if not args.url and not args.file:
        raise SystemExit("Pasa --url (descargar de YouTube) o --file "
                         "(archivo local). En modo local, --url es opcional "
                         "y solo se usa para subtitulos y enlaces.")
    os.makedirs(args.out, exist_ok=True)
    workdir = os.path.join(args.out, "_work")
    os.makedirs(workdir, exist_ok=True)

    info = {}
    if args.metrics:
        with open(args.metrics, encoding="utf-8") as f:
            info = json.load(f)
    vtt = None
    if args.file:
        # --- modo pivote: el video ya lo bajo Oscar; solo se usan metricas ---
        video_path = args.file
        if not os.path.exists(video_path):
            raise SystemExit(f"No existe el archivo local: {video_path}")
        title = info.get("title") or os.path.basename(video_path)
        duration = float(info.get("duration") or 0) or ffprobe_duration(video_path)
        if duration <= 0:
            raise SystemExit("No se pudo determinar la duracion del archivo.")
        heatmap = info.get("heatmap") or []
        chapters = info.get("chapters") or []
        comments = info.get("comments") or []
        print(f"Video local: {title} ({fmt_hms(duration)})", flush=True)
        print(f"Heatmap: {'si' if heatmap else 'no'} ({len(heatmap)} marcadores); "
              f"capitulos: {len(chapters)}; comentarios: {len(comments)}", flush=True)
        if args.url:
            # subtitulos opcionales: solo si YouTube los entrega
            try:
                vtt = download_subs(args.url, os.path.join(workdir, "subs"))
            except Exception as e:  # noqa: BLE001 - subtitulos opcionales
                print("Aviso: no se pudieron bajar subtitulos:", e, flush=True)
                vtt = None
        loud = loudness_per_second(video_path, workdir)
        buckets = comment_buckets(comments, duration)
    else:
        # --- modo original: descargar todo de YouTube ---
        info = get_info(args.url)
        title = info.get("title") or "Video de YouTube"
        duration = float(info.get("duration") or 0)
        if duration < args.length * 2:
            raise SystemExit("El video es demasiado corto para sacar clips.")
        heatmap = info.get("heatmap") or []
        chapters = info.get("chapters") or []
        print(f"Video: {title} ({fmt_hms(duration)}, "
              f"{info.get('view_count') or '?'} vistas)", flush=True)
        print(f"Heatmap: {'si' if heatmap else 'no'} ({len(heatmap)} marcadores); "
              f"capitulos: {len(chapters)}", flush=True)

        video_path = os.path.join(workdir, "video.mp4")
        download_video(args.url, video_path)
        vtt = download_subs(args.url, os.path.join(workdir, "subs"))
        loud = loudness_per_second(video_path, workdir)
        buckets = comment_density(args.url, duration)

    if duration < args.length * 2:
        raise SystemExit("El video es demasiado corto para sacar clips.")
    video_url = args.url or ""

    # --- puntuacion por ventana ---
    step = 5
    starts = list(range(0, int(duration) - args.length, step))
    heat_vals, loud_vals, com_vals = [], [], []
    for s in starts:
        e = s + args.length
        heat_vals.append(heat_in_window(heatmap, s, e))
        if loud:
            seg = loud[s:min(e, len(loud))]
            lin = sum(10 ** (v / 20.0) for v in seg) / max(1, len(seg))
            loud_vals.append(20 * math.log10(lin) if lin > 0 else -80.0)
        else:
            loud_vals.append(0.0)
        com_vals.append(sum(buckets.get(int(t // 30), 0)
                            for t in range(s, e, 30)))
    # la senal de volumen esta en dB: la pasamos a 0..1 con su propio rango
    if loud:
        lo, hi = min(loud_vals), max(loud_vals)
        loud_vals = [(v - lo) / (hi - lo) if hi > lo else 0.0 for v in loud_vals]
    heat_n, com_n = norm(heat_vals), norm([float(v) for v in com_vals])
    has_heat = any(heat_vals)
    has_com = any(com_vals)
    has_loud = bool(loud) and max(loud_vals) > 0
    w_heat, w_loud, w_com = (0.45, 0.35, 0.20) if has_heat else (0.0, 0.7, 0.3)
    if not has_com:
        w_com = 0.0
        w_heat, w_loud = w_heat, w_loud
    tot = w_heat + w_loud + w_com or 1.0
    w_heat, w_loud, w_com = w_heat / tot, w_loud / tot, w_com / tot

    scored = []
    for i, s in enumerate(starts):
        score = w_heat * heat_n[i] + w_loud * loud_vals[i] + w_com * com_n[i]
        # pequeno impulso si el corte cae justo despues del inicio de un capitulo
        chap_boost = 0.0
        for ch in chapters:
            cs = float(ch.get("start_time", 0))
            if 0 <= s - cs <= 30:
                chap_boost = 0.05
                break
        score += chap_boost
        dom = "heat" if heat_n[i] >= loud_vals[i] and heat_n[i] >= com_n[i] else (
            "loud" if loud_vals[i] >= com_n[i] else "com")
        scored.append((score, s, dom))
    scored.sort(reverse=True)

    min_gap = max(args.length, 45)
    picked = []
    for score, s, dom in scored:
        if all(abs(s - p[1]) >= min_gap for p in picked):
            picked.append((score, s, dom))
        if len(picked) >= args.clips:
            break
    picked.sort(key=lambda p: p[1])

    reasons = {
        "heat": "Lo mas repetido del video",
        "loud": "Pico de energia del publico",
        "com": "Muy comentado en ese minuto",
    }
    moments = []
    for rank, (score, s, dom) in enumerate(picked, 1):
        e = s + args.length
        clip = os.path.join(args.out, f"clip_{rank:02d}.mp4")
        ass = None
        if vtt:
            ass = vtt_to_ass(vtt, s, e, os.path.join(workdir, f"clip_{rank:02d}.ass"))
        print(f"Cortando clip {rank}: {fmt_hms(s)} - {fmt_hms(e)} "
              f"(puntaje {score:.2f}, {reasons[dom]})", flush=True)
        cut_clip(video_path, s, args.length, clip, ass)
        thumb(video_path, s + 2, os.path.join(args.out, f"thumb_{rank:02d}.jpg"))
        moments.append({
            "rank": rank,
            "file": os.path.basename(clip),
            "thumb": f"thumb_{rank:02d}.jpg",
            "start": s,
            "end": e,
            "start_hms": fmt_hms(s),
            "end_hms": fmt_hms(e),
            "score": round(score, 2),
            "reason": reasons[dom],
            "youtube_url": (f"{video_url}&t={s}s" if "?" in video_url
                          else f"{video_url}?t={s}s") if video_url else "",
        })

    summary = {
        "video": {
            "title": title,
            "uploader": info.get("uploader"),
            "duration": duration,
            "duration_hms": fmt_hms(duration),
            "url": video_url,
            "view_count": info.get("view_count"),
            "heatmap_available": bool(heatmap),
        },
        "moments": moments,
    }
    with open(os.path.join(args.out, "momentos.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
    notes = [f"# Clips de: {title}", "",
             f"Video original: {video_url or title}", ""]
    for m in moments:
        notes.append(f"{m['rank']}. {m['start_hms']} - {m['end_hms']} "
                     f"({m['reason']}, puntaje {m['score']}) — {m['file']}")
    with open(os.path.join(args.out, "release_notes.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(notes) + "\n")
    print(f"Listo: {len(moments)} clips en {args.out}/", flush=True)


if __name__ == "__main__":
    main()
