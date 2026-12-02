# Directo Clips

Los videos mas virales del mundo y sus mejores momentos cortados en
vertical (1080x1920), listos para subir a Reels, Shorts o TikTok.

## Como funciona (pivote 2026-12-02)

YouTube bloquea las descargas desde servidores con el experimento
SABR-only ("Only images are available"): 13 pruebas fallaron por eso,
con y sin cookies, con video largo y corto. Asi que el video ya no se
baja de YouTube: **tu lo bajas en tu telefono, lo subes a tu Google
Drive y pegas el enlace en la app**. El sistema solo toma las metricas
del video en YouTube y corta el archivo que tu proporcionas.

`clip_finder.py` combina las metricas del propio video:

1. **El grafico "Mas reproducido" de YouTube** (heatmap que expone yt-dlp).
2. **La energia del audio** por segundo: aplausos, coros que explotan, solos.
3. **Comentarios con timestamps** ("el solo del 2:34").
4. **Capitulos** del video: los cortes caen cerca del inicio de un tema.

Cada momento recibe un puntaje y un motivo. Los clips se cortan con ffmpeg
en vertical, con subtitulos quemados cuando YouTube tiene subtitulos
automaticos.

## Uso

### Desde la web

Abre la app (carpeta `web/`, desplegada en Vercel):

1. **Virales ahora**: la lista de los videos mas vistos del momento
   (archivo `web/trending.json`, actualizado por el workflow cada 6 h).
   Cada tarjeta trae el enlace a YouTube y un boton "Bajar video"
   (best-effort: a veces YouTube lo bloquea; entonces baja el video en
   tu telefono).
2. **Procesa tu video**: pega el link de YouTube (para las metricas) y
   el link de Google Drive con el archivo (publico: "cualquier persona
   con el enlace"), elige cuantos clips y de cuantos segundos. La app
   dispara el workflow y te muestra los clips cuando terminan, con su
   minuto, puntaje y motivo, y el boton de descarga de cada uno.

### Manual (GitHub Actions)

Actions -> "Sacar clips" -> Run workflow, con el modo (`clips`,
`download` o `trending`), la URL de YouTube, el enlace de Drive, el
numero de clips, la duracion y un tag (ej. `clips-20261202-0130-ab12`).
Los clips (o el video descargado) quedan en el release con ese tag.

### Local

```bash
# Modo pivote: archivo local + metricas pre-obtenidas
yt-dlp --skip-download --dump-json --write-comments \
  --extractor-args youtube:max_comments=300 \
  "https://www.youtube.com/watch?v=..." > metrics.json
python3 clip_finder.py --file video.mp4 --metrics metrics.json \
  --url "https://www.youtube.com/watch?v=..." \
  --clips 5 --length 30 --out out

# Modo original (descargar de YouTube; hoy suele bloquearlo)
python3 clip_finder.py --url "https://www.youtube.com/watch?v=..." \
  --clips 5 --length 30 --out out

# Bajar un archivo de Drive
python3 drive_download.py --url "https://drive.google.com/file/d/ID/view" \
  --out video.mp4

# Actualizar la lista de virales
python3 trending.py --out web/trending.json
```

## Limites honestos

- El heatmap solo existe en videos con suficientes vistas y retencion.
  Sin el, el analisis se apoya en volumen, comentarios y capitulos.
- **La lista de virales hoy sale vacia**: YouTube elimino la pagina de
  tendencias en 2025 y yt-dlp ya no puede leerla sin llave. El siguiente
  paso es una llave GRATUITA de YouTube Data API (mostPopular por
  region) guardada como secreto `YT_API_KEY`; con ella `trending.py`
  puede llenar la lista. Mientras tanto el formulario de proceso
  funciona con cualquier link de YouTube.
- La descarga directa desde YouTube es best-effort: YouTube la bloquea
  de forma intermitente. La via fiable es bajar el video en el telefono
  y subirlo a Drive.
- Los clips son fragmentos del video original: para publicarlos en
  Facebook conviene usar conciertos grabados por fans o de TV, igual que
  con cualquier otro contenido con derechos.
