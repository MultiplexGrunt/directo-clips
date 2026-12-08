const ytInput = document.getElementById("yturl");
const driveInput = document.getElementById("driveurl");
const form = document.getElementById("form");
const clipsSel = document.getElementById("clips");
const lengthSel = document.getElementById("length");
const goBtn = document.getElementById("go");
const statusEl = document.getElementById("status");
const errorEl = document.getElementById("error");
const resultsEl = document.getElementById("results");
const feedEl = document.getElementById("feed");
const feedNoteEl = document.getElementById("feed-note");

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

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtViews(n) {
  n = Number(n || 0);
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(".", ",") + " mil M vistas";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(".", ",") + " M vistas";
  if (n >= 1e3) return Math.round(n / 1e3) + " mil vistas";
  return n + " vistas";
}

// ---------- Feed de virales ----------
async function loadFeed() {
  try {
    const r = await fetch("/trending.json", { cache: "no-store" });
    if (!r.ok) throw new Error("sin datos");
    const d = await r.json();
    const videos = d.videos || [];
    if (d.note) {
      feedNoteEl.style.display = "block";
      feedNoteEl.textContent = d.note;
    } else if (d.generated_at) {
      feedNoteEl.style.display = "block";
      const when = new Date(d.generated_at);
      feedNoteEl.textContent = "Actualizado: " + when.toLocaleString("es-MX", { timeZone: "America/Mexico_City" }) + ".";
    }
    if (!videos.length) {
      feedEl.innerHTML = `<p class="sec">Aun no hay videos virales en la lista. Mientras tanto, pega cualquier link de YouTube en el formulario de abajo.</p>`;
      return;
    }
    feedEl.innerHTML = videos.map((v, i) => `
      <div class="vcard" data-vid="${escapeHtml(v.id)}">
        <img src="${escapeHtml(v.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">
        <div class="body">
          <div class="t">${escapeHtml(v.title)}</div>
          <div class="m">${escapeHtml(v.channel)} &middot; ${fmtViews(v.views)}</div>
          <div class="acts">
            <a class="ytb" href="${escapeHtml(v.url)}" target="_blank" rel="noopener">Ver en YouTube</a>
            <button class="dlv" data-url="${escapeHtml(v.url)}">Bajar video</button>
          </div>
          <div class="dlmsg" style="display:none"></div>
        </div>
      </div>`).join("");
    feedEl.querySelectorAll("button.dlv").forEach((b) => {
      b.addEventListener("click", () => startDownload(b));
    });
  } catch (e) {
    feedEl.innerHTML = `<p class="sec">No se pudo cargar la lista de virales por ahora. Puedes pegar cualquier link de YouTube en el formulario de abajo.</p>`;
  }
}

async function startDownload(btn) {
  const card = btn.closest(".vcard");
  const msg = card.querySelector(".dlmsg");
  const url = btn.dataset.url;
  btn.disabled = true;
  btn.textContent = "Pidiendo descarga…";
  msg.style.display = "block";
  msg.textContent = "Intentando bajar el video de YouTube…";
  try {
    const r = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "download", youtube_url: url }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "No se pudo iniciar la descarga");
    const t0 = Date.now();
    const timer = setInterval(async () => {
      try {
        const s = await fetch(`/api/status?tag=${encodeURIComponent(d.tag)}&since=${encodeURIComponent(d.since)}`);
        const st = await s.json();
        if (st.status === "done" && st.download_url) {
          clearInterval(timer);
          btn.disabled = false;
          btn.textContent = "Bajar video";
          msg.innerHTML = `<a href="${st.download_url}">Descargar el video</a> (listo en ${Math.round((Date.now() - t0) / 1000)} s) &middot; <a href="${st.release_url}" target="_blank" rel="noopener">release</a>`;
        } else if (st.status === "failed" || st.status === "failure") {
          clearInterval(timer);
          btn.disabled = false;
          btn.textContent = "Bajar video";
          msg.textContent = "YouTube bloqueo la descarga desde el servidor. Abre el enlace y bajalo en tu telefono como siempre.";
        } else {
          msg.textContent = "Bajando el video… (" + Math.round((Date.now() - t0) / 1000) + " s)";
        }
      } catch (e) {
        msg.textContent = "Esperando respuesta del servidor…";
      }
    }, 20000);
  } catch (err) {
    btn.disabled = false;
    btn.textContent = "Bajar video";
    msg.textContent = "No se pudo iniciar la descarga: " + err.message;
  }
}

// ---------- Resultados de clips ----------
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
        ${c.youtube_url ? `<a class="yt" href="${c.youtube_url}" target="_blank" rel="noopener">Ver momento en YouTube</a>` : ""}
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
      showError("El analisis fallo. Revisa que el link de YouTube sea un video publico. Si YouTube bloqueo la descarga, sube el video a tu Drive (publico) y pega ese enlace tambien, e intentalo de nuevo.");
      return;
    }
    const stage = d.status === "queued" ? "En cola, esperando un trabajador libre…"
      : d.status === "in_progress" ? "Bajando tu video y cortando los clips…"
      : "Trabajando…";
    showStatus(`<span class="spin"></span>${stage} (${elapsed()})<br><span style="color:var(--muted);font-size:13px">Puede tardar varios minutos. Puedes cerrar y volver luego: los clips quedan guardados.</span>`);
  } catch (e) {
    showStatus(`<span class="spin"></span>Esperando respuesta del servidor… (${elapsed()})`);
  }
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideError();
  resultsEl.style.display = "none";
  resultsEl.innerHTML = "";
  const youtube_url = ytInput.value.trim();
  const drive_url = driveInput.value.trim();
  if (!/youtu\.?be/.test(youtube_url)) {
    showError("Ese link no parece de YouTube. Pega la URL completa del video.");
    return;
  }
  if (drive_url && !/drive\.google\.com/.test(drive_url)) {
    showError("Ese link no parece de Google Drive. Si lo pegas, debe ser el enlace para compartir del archivo.");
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
      body: JSON.stringify({ mode: "clips", youtube_url, drive_url, clips: Number(clipsSel.value), length: Number(lengthSel.value) }),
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

loadFeed();
