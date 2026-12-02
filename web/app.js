const form = document.getElementById("form");
const urlInput = document.getElementById("url");
const clipsSel = document.getElementById("clips");
const lengthSel = document.getElementById("length");
const goBtn = document.getElementById("go");
const statusEl = document.getElementById("status");
const errorEl = document.getElementById("error");
const resultsEl = document.getElementById("results");

let pollTimer = null;
let startedAt = null;

function showStatus(html) {
  statusEl.style.display = "block";
  statusEl.innerHTML = html;
}
function showError(msg) {
  errorEl.style.display = "block";
  errorEl.textContent = msg;
}
function hideError() { errorEl.style.display = "none"; }

function elapsed() {
  if (!startedAt) return "";
  const s = Math.floor((Date.now() - startedAt) / 1000);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m} min ${s % 60} s` : `${s} s`;
}

function renderResults(data) {
  const v = data.video;
  const clips = data.moments || [];
  const assets = {};
  for (const a of data.assets || []) assets[a.name] = a;
  let html = `<h2>${escapeHtml(v.title || "Video")}</h2>
    <p class="vmeta">${escapeHtml(v.duration_hms || "")} &middot; ${Number(v.view_count || 0).toLocaleString("es-MX")} vistas
    &middot; ${v.heatmap_available ? "con grafico de Mas reproducido" : "sin grafico de Mas reproducido (se uso volumen y comentarios)"}</p>`;
  clips.forEach((c) => {
    const a = assets[c.file];
    const pct = Math.round((c.score || 0) * 100);
    html += `<div class="clip">
      <div class="top"><span class="rank">#${c.rank}</span>
      <span class="time">${escapeHtml(c.start_hms)} &ndash; ${escapeHtml(c.end_hms)}</span></div>
      <div class="reason">${escapeHtml(c.reason)} &middot; puntaje ${pct}/100</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="actions">
        ${a ? `<a class="dl" href="${a.download_url}" download="${c.file}">Descargar clip</a>` : ""}
        ${a ? `<button class="cp" data-url="${a.download_url}">Copiar enlace</button>` : ""}
        <a class="yt" href="${c.youtube_url}" target="_blank" rel="noopener">Ver momento en YouTube</a>
      </div>
    </div>`;
  });
  html += `<p class="vmeta">Tambien estan en el <a href="${data.release_url}" target="_blank" rel="noopener" style="color:var(--gold)">release de GitHub</a>.</p>`;
  resultsEl.innerHTML = html;
  resultsEl.style.display = "block";
  resultsEl.querySelectorAll("button.cp").forEach((b) => {
    b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.dataset.url); b.textContent = "Copiado"; }
      catch (e) { b.textContent = "Copia el enlace manualmente"; }
      setTimeout(() => { b.textContent = "Copiar enlace"; }, 2000);
    });
  });
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

async function poll(tag, since) {
  try {
    const r = await fetch(`/api/status?tag=${encodeURIComponent(tag)}&since=${encodeURIComponent(since)}`);
    const d = await r.json();
    if (d.status === "done") {
      clearInterval(pollTimer);
      goBtn.disabled = false;
      goBtn.textContent = "Sacar los mejores momentos";
      showStatus(`Listo en ${elapsed()}: ${d.moments.length} clips.`);
      renderResults(d);
      return;
    }
    if (d.status === "failed" || d.status === "failure") {
      clearInterval(pollTimer);
      goBtn.disabled = false;
      goBtn.textContent = "Sacar los mejores momentos";
      showError("El analisis fallo. Revisa que el link sea un video publico de YouTube e intentalo de nuevo.");
      return;
    }
    const stage = d.status === "queued" ? "En cola, esperando un trabajador libre…"
      : d.status === "in_progress" ? "Analizando el video y cortando los clips…"
      : "Trabajando…";
    showStatus(`<span class="spin"></span>${stage} (${elapsed()})<br><span style="color:var(--muted);font-size:13px">En videos largos puede tardar varios minutos. Puedes cerrar y volver luego: los clips quedan guardados.</span>`);
  } catch (e) {
    showStatus(`<span class="spin"></span>Esperando respuesta del servidor… (${elapsed()})`);
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideError();
  resultsEl.style.display = "none";
  resultsEl.innerHTML = "";
  const url = urlInput.value.trim();
  if (!/youtu\.?be/.test(url)) {
    showError("Ese link no parece de YouTube. Pega la URL completa del video.");
    return;
  }
  goBtn.disabled = true;
  goBtn.textContent = "Analizando…";
  startedAt = Date.now();
  showStatus(`<span class="spin"></span>Enviando el video al analisis…`);
  try {
    const r = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, clips: Number(clipsSel.value), length: Number(lengthSel.value) }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "No se pudo iniciar el analisis");
    showStatus(`<span class="spin"></span>Analisis iniciado. En cola… (0 s)`);
    clearInterval(pollTimer);
    pollTimer = setInterval(() => poll(d.tag, d.since), 20000);
    poll(d.tag, d.since);
  } catch (err) {
    goBtn.disabled = false;
    goBtn.textContent = "Sacar los mejores momentos";
    showError("No se pudo iniciar el analisis: " + err.message);
  }
});
