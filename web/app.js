// Directo Clips — frontend.
// Los trabajos se guardan en localStorage: al enviar uno queda en la
// cola de este navegador, y al volver a entrar la pagina reanuda el
// seguimiento automaticamente. Los terminados guardan sus resultados
// para volver a verlos sin depender del servidor.
const ytInput = document.getElementById("yturl");
const driveInput = document.getElementById("driveurl");
const form = document.getElementById("form");
const clipsSel = document.getElementById("clips");
const lengthSel = document.getElementById("length");
const goBtn = document.getElementById("go");
const statusEl = document.getElementById("status");
const errorEl = document.getElementById("error");
const resultsEl = document.getElementById("results");
const jobsEl = document.getElementById("jobs");

const STORE_KEY = "directoclips.jobs.v1";
const MAX_JOBS = 10;
const POLL_MS = 15000;

let pollTimer = null;
let selectedTag = null; // trabajo que se muestra en el panel de estado

// ---------- Persistencia ----------
function loadJobs() {
  try {
    const list = JSON.parse(localStorage.getItem(STORE_KEY));
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}
function saveJobs(jobs) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(jobs.slice(0, MAX_JOBS)));
  } catch (e) { /* almacenamiento lleno o bloqueado: se sigue sin guardar */ }
}
function upsertJob(job) {
  const jobs = loadJobs();
  const i = jobs.findIndex((j) => j.tag === job.tag);
  if (i >= 0) jobs[i] = Object.assign({}, jobs[i], job);
  else jobs.unshift(job);
  saveJobs(jobs);
  renderJobs();
  return jobs.find((j) => j.tag === job.tag) || job;
}
function removeJob(tag) {
  saveJobs(loadJobs().filter((j) => j.tag !== tag));
  if (selectedTag === tag) {
    selectedTag = null;
    statusEl.style.display = "none";
    resultsEl.style.display = "none";
  }
  renderJobs();
}
function isActive(job) {
  return ["queued", "in_progress", "waiting", "requested", "completed", "working"].includes(job.status);
}

// ---------- Utilidades ----------
function showStatus(html) {
  statusEl.style.display = "block";
  statusEl.innerHTML = html;
}
function showError(msg) {
  errorEl.style.display = "block";
  errorEl.textContent = msg;
}
function hideError() { errorEl.style.display = "none"; }

function elapsed(startedAt) {
  if (!startedAt) return "";
  const s = Math.floor((Date.now() - startedAt) / 1000);
  const m = Math.floor(s / 60);
  return m > 0 ? `${m} min ${s % 60} s` : `${s} s`;
}
function fmtDate(ts) {
  try {
    return new Date(ts).toLocaleString("es-MX", { timeZone: "America/Mexico_City" });
  } catch (e) {
    return "";
  }
}
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
function shortUrl(u) {
  const s = String(u || "");
  return s.length > 64 ? s.slice(0, 61) + "…" : s;
}

// ---------- Pasos del proceso ----------
const STEPS_CLIPS = [
  { key: "queued", label: "En cola" },
  { key: "downloading", label: "Descargando video" },
  { key: "analyzing", label: "Analizando momentos" },
  { key: "cutting", label: "Cortando clips" },
  { key: "publishing", label: "Publicando" },
  { key: "done", label: "Listo" },
];
const STEPS_DOWNLOAD = [
  { key: "queued", label: "En cola" },
  { key: "downloading", label: "Descargando video" },
  { key: "publishing", label: "Publicando" },
  { key: "done", label: "Listo" },
];
function stepsFor(job) {
  return job.mode === "download" ? STEPS_DOWNLOAD : STEPS_CLIPS;
}
function stageIndex(job) {
  if (job.status === "done") return stepsFor(job).length - 1;
  const order = ["queued", "preparing", "downloading", "analyzing", "cutting", "publishing", "working"];
  const stage = job.stage || job.status;
  const map = { queued: 0, preparing: 0, downloading: 1, analyzing: 2, cutting: 3, publishing: 4, working: -1 };
  if (stage === "working") return job._lastIndex != null ? job._lastIndex : 0;
  return map[stage] != null ? map[stage] : 0;
}
function pillFor(job) {
  if (job.status === "done") return `<span class="pill done">Listo</span>`;
  if (job.status === "failed") return `<span class="pill failed">Falló</span>`;
  if (job.status === "queued") return `<span class="pill queued">En cola</span>`;
  return `<span class="pill working">Procesando</span>`;
}

function renderStatus(job) {
  const steps = stepsFor(job);
  const idx = job.status === "failed"
    ? stageIndex(Object.assign({}, job, { status: "in_progress" }))
    : stageIndex(job);
  if (job.status !== "failed" && job.status !== "done") job._lastIndex = idx;
  const failedIdx = job.status === "failed" ? idx : -1;
  let headline;
  if (job.status === "done") {
    headline = job.mode === "download"
      ? `Video listo en ${elapsed(job.startedAt)}.`
      : `Listo en ${elapsed(job.startedAt)}: ${job.moments ? job.moments.length : "?"} clips.`;
  } else if (job.status === "failed") {
    headline = `El trabajo falló. ${escapeHtml(job.failed_reason || "")}`;
  } else {
    const active = steps[Math.min(idx, steps.length - 1)];
    headline = `<span class="spin"></span>${escapeHtml(active.label)}… (${elapsed(job.startedAt)})`;
  }
  const items = steps.map((s, i) => {
    let cls = "pending", mark = "•";
    if (job.status === "failed" && i === failedIdx) { cls = "failed"; mark = "✕"; }
    else if (i < idx || job.status === "done") { cls = "done"; mark = "✓"; }
    else if (i === idx && job.status !== "done" && job.status !== "failed") { cls = "active"; mark = "•"; }
    return `<li class="${cls}"><span class="mark">${mark}</span>${escapeHtml(s.label)}</li>`;
  }).join("");
  const detail = job.current_step && job.status !== "done"
    ? `<div class="runlink">Paso actual en GitHub: ${escapeHtml(job.current_step)}</div>` : "";
  const link = job.run_url
    ? `<div class="runlink"><a href="${escapeHtml(job.run_url)}" target="_blank" rel="noopener">Ver el proceso en GitHub</a> · se actualiza solo cada ${POLL_MS / 1000} s</div>`
    : `<div class="runlink">Se actualiza solo cada ${POLL_MS / 1000} s. Puedes salir y volver: el trabajo sigue aquí.</div>`;
  showStatus(`<div>${headline}</div><ul class="steps">${items}</ul>${detail}${link}`);
}

// ---------- Lista "Mis trabajos" ----------
function renderJobs() {
  const jobs = loadJobs();
  if (!jobs.length) {
    jobsEl.innerHTML = `<div class="empty">Aún no tienes trabajos. Los que envíes quedarán guardados aquí, en este navegador, con su estado y sus resultados.</div>`;
    return;
  }
  jobsEl.innerHTML = jobs.map((j) => {
    const title = (j.video && j.video.title) || j.youtube_url;
    const selCount = (j.selected || []).length;
    const meta = `${fmtDate(j.startedAt)} · ${j.mode === "download" ? "Descarga" : j.clips + " clips de " + j.length + " s"}${selCount ? ` · ${selCount} seleccionados` : ""}`;
    const acts = [];
    if (j.status === "done" && j.mode !== "download") {
      acts.push(`<button data-act="show" data-tag="${escapeHtml(j.tag)}">Ver resultados</button>`);
    }
    if (j.status === "done" && j.mode === "download" && j.download_url) {
      acts.push(`<a href="${escapeHtml(j.download_url)}">Descargar video</a>`);
    }
    if (j.release_url) {
      acts.push(`<a href="${escapeHtml(j.release_url)}" target="_blank" rel="noopener">Ver release</a>`);
    }
    if (j.run_url) {
      acts.push(`<a href="${escapeHtml(j.run_url)}" target="_blank" rel="noopener">Ver en GitHub</a>`);
    }
    acts.push(`<button class="del" data-act="del" data-tag="${escapeHtml(j.tag)}">Eliminar</button>`);
    return `<div class="job ${isActive(j) ? "active" : ""}" data-tag="${escapeHtml(j.tag)}">
      <div class="jt">${escapeHtml(shortUrl(title))}</div>
      <div class="jm">${pillFor(j)} ${escapeHtml(meta)}</div>
      <div class="jacts">${acts.join("")}</div>
    </div>`;
  }).join("");
  jobsEl.querySelectorAll("[data-act]").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const tag = b.getAttribute("data-tag");
      if (b.getAttribute("data-act") === "del") { removeJob(tag); return; }
      const job = loadJobs().find((j) => j.tag === tag);
      if (job && job.status === "done") {
        selectedTag = tag;
        renderStatus(job);
        renderResults(job);
        resultsEl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
  jobsEl.querySelectorAll(".job").forEach((el) => {
    el.addEventListener("click", () => {
      const job = loadJobs().find((j) => j.tag === el.getAttribute("data-tag"));
      if (job && job.status === "done") {
        selectedTag = job.tag;
        renderStatus(job);
        renderResults(job);
        resultsEl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
}

// ---------- Resultados de clips ----------
function clipDuration(c) {
  const d = (Number(c.end) || 0) - (Number(c.start) || 0);
  return d > 0 ? `${d} s` : "";
}
function selectedFiles(job) {
  return Array.isArray(job.selected) ? job.selected : [];
}
function showNote(msg) {
  const el = document.getElementById("note");
  if (!el) return;
  el.style.display = "block";
  el.textContent = msg;
}
function renderSelectedSummary(job) {
  const el = document.getElementById("selsum");
  if (!el) return;
  const sel = selectedFiles(job);
  const btn = document.getElementById("del-sel");
  if (btn) {
    btn.disabled = sel.length === 0;
    btn.textContent = sel.length ? `Borrar seleccionados (${sel.length})` : "Borrar seleccionados";
  }
  if (!sel.length) {
    el.innerHTML = `Marca los clips que quieras publicar: quedan guardados aquí y puedes decirme en el chat cuáles son por su número y momento.`;
    return;
  }
  const items = sel.map((f) => {
    const c = (job.moments || []).find((m) => m.file === f);
    const a = (job.assets || []).find((x) => x.name === f);
    const label = c ? `#${c.rank} (${c.start_hms}–${c.end_hms})` : f;
    return `<strong>${escapeHtml(label)}</strong>${a ? ` · <a href="${escapeHtml(a.download_url)}" target="_blank" rel="noopener">enlace directo</a>` : ""}`;
  }).join("<br>");
  el.innerHTML = `Seleccionados para publicar:<br>${items}`;
}

async function deleteSelected(tag) {
  const job = loadJobs().find((j) => j.tag === tag);
  if (!job) return;
  const sel = selectedFiles(job);
  if (!sel.length) return;
  const lines = sel.map((f) => {
    const c = (job.moments || []).find((m) => m.file === f);
    return c ? `#${c.rank} (${c.start_hms}–${c.end_hms})` : f;
  });
  if (!confirm(`¿Borrar ${sel.length} clip(s)?\n${lines.join("\n")}\nSe eliminarán del release de GitHub y de esta lista.`)) return;
  // Refrescar el trabajo para tener el id de cada asset (lo devuelve /api/status).
  let fresh = job;
  try { fresh = await pollJob(job); } catch (e) { /* se sigue con lo guardado */ }
  let deleted = 0;
  let failed = 0;
  for (const f of sel) {
    const a = (fresh.assets || []).find((x) => x.name === f);
    try {
      if (!a || !a.id) throw new Error("sin id de asset");
      const r = await fetch("/api/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: job.tag, asset_id: a.id, asset_name: f }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo borrar");
      deleted++;
    } catch (e) {
      failed++;
    }
  }
  // Quitar de la vista y del registro local (aunque alguno falle en
  // GitHub), y no dejar que un estado posterior lo resucite.
  const cur = loadJobs().find((j) => j.tag === tag) || fresh;
  const removed = sel;
  const next = Object.assign({}, cur, {
    moments: (cur.moments || []).filter((m) => !removed.includes(m.file)),
    assets: (cur.assets || []).filter((a) => !removed.includes(a.name)),
    selected: selectedFiles(cur).filter((f) => !removed.includes(f)),
    deletedClips: [...(cur.deletedClips || []), ...removed],
  });
  const saved = upsertJob(next);
  renderResults(saved);
  renderJobs();
  showNote(
    deleted
      ? `Se borraron ${deleted} clip(s) del release.${failed ? ` ${failed} no se pudieron borrar de GitHub pero se quitaron de la lista.` : ""}`
      : "No se pudo borrar de GitHub; los clips se quitaron de la lista."
  );
}

function renderResults(job) {
  if (job.mode === "download") {
    resultsEl.innerHTML = `<h2>Video listo</h2>
      <p class="vmeta">Descarga directa desde YouTube.</p>
      <div class="clip"><div class="actions">
      ${job.download_url ? `<a class="dl" href="${escapeHtml(job.download_url)}" download="${escapeHtml(job.file_name || "video.mp4")}">Descargar video</a>` : ""}
      ${job.release_url ? `<a class="yt" href="${escapeHtml(job.release_url)}" target="_blank" rel="noopener">Ver release</a>` : ""}
      </div></div>`;
    resultsEl.style.display = "block";
    return;
  }
  const data = job;
  const v = data.video || {};
  const deleted = job.deletedClips || [];
  const clips = (data.moments || []).filter((c) => !deleted.includes(c.file));
  const assets = {};
  for (const a of data.assets || []) assets[a.name] = a;
  const sel = selectedFiles(job);
  let html = `<div class="note" id="note"></div>
    <h2>${escapeHtml(v.title || "Video")}</h2>
    <p class="vmeta">${escapeHtml(v.duration_hms || "")} &middot; ${Number(v.view_count || 0).toLocaleString("es-MX")} vistas
    &middot; ${v.heatmap_available ? "con gráfico de Más reproducido" : "sin gráfico de Más reproducido (se usó volumen y comentarios)"}</p>
    <div class="delbar"><button class="danger" id="del-sel" ${sel.length ? "" : "disabled"}>Borrar seleccionados${sel.length ? ` (${sel.length})` : ""}</button></div>
    <p class="selsum" id="selsum"></p>`;
  clips.forEach((c) => {
    const a = assets[c.file];
    const pct = Math.round((c.score || 0) * 100);
    const isSel = sel.includes(c.file);
    html += `<div class="clip ${isSel ? "selected" : ""}" data-file="${escapeHtml(c.file)}">
      ${a ? `<video controls preload="metadata" src="/api/asset?tag=${encodeURIComponent(job.tag)}&amp;name=${encodeURIComponent(c.file)}"></video>` : ""}
      <label class="sel"><input type="checkbox" data-file="${escapeHtml(c.file)}" ${isSel ? "checked" : ""}> Seleccionar para publicar</label>
      <div class="top"><span class="rank">#${c.rank}</span>
      <span class="time">${escapeHtml(c.start_hms)} &ndash; ${escapeHtml(c.end_hms)} &middot; ${clipDuration(c)}</span></div>
      <div class="reason">${escapeHtml(c.reason)} &middot; puntaje ${pct}/100</div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="actions">
        ${a ? `<a class="dl" href="${a.download_url}" download="${c.file}">Descargar clip</a>` : ""}
        ${a ? `<button class="cp" data-url="${a.download_url}">Copiar enlace</button>` : ""}
        ${c.youtube_url ? `<a class="yt" href="${c.youtube_url}" target="_blank" rel="noopener">Ver momento en YouTube</a>` : ""}
      </div>
    </div>`;
  });
  html += `<p class="vmeta">También están en el <a href="${escapeHtml(data.release_url || "")}" target="_blank" rel="noopener" style="color:var(--accent)">release de GitHub</a>.</p>`;
  resultsEl.innerHTML = html;
  resultsEl.style.display = "block";
  resultsEl.querySelectorAll("input[type=checkbox][data-file]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const file = cb.getAttribute("data-file");
      const cur = loadJobs().find((j) => j.tag === job.tag) || job;
      let selected = selectedFiles(cur);
      if (cb.checked) {
        if (!selected.includes(file)) selected = [...selected, file];
      } else {
        selected = selected.filter((f) => f !== file);
      }
      const saved = upsertJob(Object.assign({}, cur, { selected }));
      const card = resultsEl.querySelector(`.clip[data-file="${file}"]`);
      if (card) card.classList.toggle("selected", cb.checked);
      renderSelectedSummary(saved);
      renderJobs();
    });
  });
  resultsEl.querySelectorAll("button.cp").forEach((b) => {
    b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.dataset.url); b.textContent = "Copiado"; }
      catch (e) { b.textContent = "Copia el enlace manualmente"; }
      setTimeout(() => { b.textContent = "Copiar enlace"; }, 2000);
    });
  });
  const delBtn = document.getElementById("del-sel");
  if (delBtn) delBtn.addEventListener("click", () => deleteSelected(job.tag));
  renderSelectedSummary(job);
}

// ---------- Seguimiento (polling) ----------
async function pollJob(job) {
  try {
    const r = await fetch(`/api/status?tag=${encodeURIComponent(job.tag)}&since=${encodeURIComponent(job.since)}`);
    const d = await r.json();
    if (d.error) return job; // error transitorio: se reintenta en el siguiente ciclo
    const next = Object.assign({}, job, {
      status: d.status,
      stage: d.stage || null,
      current_step: d.current_step || null,
      run_url: d.run_url || job.run_url || null,
      conclusion: d.conclusion || null,
      failed_step: d.failed_step || null,
      failed_reason: d.failed_reason || null,
      updatedAt: Date.now(),
    });
    if (d.status === "done") {
      next.status = "done";
      next.release_url = d.release_url;
      const deleted = job.deletedClips || [];
      next.assets = (d.assets || []).filter((a) => !deleted.includes(a.name));
      next.video = d.video || {};
      next.moments = (d.moments || []).filter((m) => !deleted.includes(m.file));
      if (d.mode === "download") {
        next.download_url = d.download_url;
        next.file_name = d.file_name;
      }
      const saved = upsertJob(next);
      if (selectedTag === job.tag || !selectedTag) {
        selectedTag = job.tag;
        renderStatus(saved);
        renderResults(saved);
      }
      return saved;
    }
    if (d.status === "failed") {
      next.status = "failed";
      const saved = upsertJob(next);
      if (selectedTag === job.tag || !selectedTag) {
        selectedTag = job.tag;
        renderStatus(saved);
        showError(`El análisis falló. ${saved.failed_reason || ""} Revisa el enlace al run en GitHub para ver el detalle. Si YouTube bloqueó la descarga, sube el video a tu Drive (público) y pega ese enlace también, e inténtalo de nuevo.`);
      }
      return saved;
    }
    // Activo (queued / in_progress / completed sin release todavía):
    // se guarda el progreso y se sigue preguntando.
    const saved = upsertJob(next);
    if (selectedTag === job.tag || !selectedTag) {
      selectedTag = job.tag;
      renderStatus(saved);
    }
    return saved;
  } catch (e) {
    // Sin red o servidor ocupado: no se pierde el trabajo, se reintenta.
    return job;
  }
}

function pollActiveJobs() {
  const active = loadJobs().filter(isActive);
  if (!active.length) {
    clearInterval(pollTimer);
    pollTimer = null;
    return;
  }
  active.forEach((job) => { pollJob(job); });
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(pollActiveJobs, POLL_MS);
  pollActiveJobs();
}

// ---------- Envío del formulario ----------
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
  showStatus(`<span class="spin"></span>Enviando el video al análisis…`);
  try {
    const r = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "clips", youtube_url, drive_url, clips: Number(clipsSel.value), length: Number(lengthSel.value) }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "No se pudo iniciar el análisis");
    const job = upsertJob({
      tag: d.tag,
      since: d.since,
      mode: "clips",
      youtube_url,
      drive_url,
      clips: Number(clipsSel.value),
      length: Number(lengthSel.value),
      startedAt: Date.now(),
      status: "queued",
      stage: "queued",
    });
    selectedTag = job.tag;
    goBtn.disabled = false;
    goBtn.textContent = "Sacar los mejores momentos";
    renderStatus(job);
    startPolling();
  } catch (err) {
    goBtn.disabled = false;
    goBtn.textContent = "Sacar los mejores momentos";
    showError("No se pudo iniciar el análisis: " + err.message);
  }
});

// ---------- Al cargar: restaurar trabajos y reanudar el seguimiento ----------
renderJobs();
const pending = loadJobs().filter(isActive);
if (pending.length) {
  selectedTag = pending[0].tag;
  renderStatus(pending[0]);
  startPolling();
}
