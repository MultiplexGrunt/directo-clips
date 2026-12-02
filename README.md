# Directo Clips

Pega el link de un video largo de YouTube y recibe sus mejores momentos
cortados en vertical (1080x1920), listos para subir a Reels, Shorts o TikTok.

## Como funciona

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

Abre la app (carpeta `web/`, desplegada en Vercel), pega la URL, elige
cuantos clips quieres y de cuantos segundos. La app dispara este workflow
y te muestra los clips cuando terminan, con su minuto, puntaje y motivo,
y el boton de descarga de cada uno.

### Manual (GitHub Actions)

Actions -> "Sacar clips" -> Run workflow, con la URL, el numero de clips,
la duracion y un tag (ej. `clips-20261201-1830-ab12`). Los clips quedan
en el release con ese tag.

### Local

```bash
pip install yt-dlp
python3 clip_finder.py --url "https://www.youtube.com/watch?v=..." \
  --clips 5 --length 30 --out out
```

## Limites honestos

- El heatmap solo existe en videos con suficientes vistas y retencion.
  Sin el, el analisis se apoya en volumen, comentarios y capitulos.
- Los clips son fragmentos del video original: para publicarlos en
  Facebook conviene usar conciertos grabados por fans o de TV, igual que
  con cualquier otro contenido con derechos.
