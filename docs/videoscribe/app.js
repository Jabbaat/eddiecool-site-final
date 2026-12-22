(() => {
  "use strict";

  const ALLOWED_EXTENSIONS = [".mp4", ".webm", ".mov", ".m4v", ".mkv"];
  const MAX_MB = 45;
  const THEME_STORAGE_KEY = "videoscribe-theme";

  const form = document.getElementById("transcribe-form");
  const videoInput = document.getElementById("video-input");
  const dropzone = document.getElementById("dropzone");
  const fileSummary = document.getElementById("file-summary");
  const submitBtn = document.getElementById("submit-btn");
  const resetBtn = document.getElementById("reset-btn");
  const errorBox = document.getElementById("error-box");
  const statusBox = document.getElementById("status-box");
  const apiBadge = document.getElementById("api-badge");
  const apiBadgeText = document.getElementById("api-badge-text");
  const stageLed = document.getElementById("stage-led");
  const videoPlayer = document.getElementById("video-player");
  const playerEmpty = document.getElementById("player-empty");
  const stageDuration = document.getElementById("stage-duration");

  const progressWrap = document.getElementById("progress-wrap");
  const progressBar = document.getElementById("progress-bar");
  const progressLabel = document.getElementById("progress-label");
  const progressPct = document.getElementById("progress-pct");

  const kpiFile = document.getElementById("kpi-file");
  const kpiFileSub = document.getElementById("kpi-file-sub");
  const kpiEngine = document.getElementById("kpi-engine");
  const kpiEngineSub = document.getElementById("kpi-engine-sub");
  const kpiSegments = document.getElementById("kpi-segments");
  const kpiWords = document.getElementById("kpi-words");
  const kpiEdits = document.getElementById("kpi-edits");

  const transcriptList = document.getElementById("transcript-list");
  const transcriptEmpty = document.getElementById("transcript-empty");
  const transcriptMeta = document.getElementById("transcript-meta");
  const transcriptNote = document.getElementById("transcript-note");

  const editorToolbar = document.getElementById("editor-toolbar");
  const searchInput = document.getElementById("search-input");
  const searchCount = document.getElementById("search-count");
  const findInput = document.getElementById("find-input");
  const replaceInput = document.getElementById("replace-input");
  const replaceAllBtn = document.getElementById("replace-all-btn");
  const editCounter = document.getElementById("edit-counter");
  const revertEditsBtn = document.getElementById("revert-edits-btn");

  const downloadSrtBtn = document.getElementById("download-srt");
  const downloadVttBtn = document.getElementById("download-vtt");
  const downloadAssBtn = document.getElementById("download-ass");
  const downloadTxtBtn = document.getElementById("download-txt");
  const downloadJsonBtn = document.getElementById("download-json");
  const copyTxtBtn = document.getElementById("copy-txt");
  const copyChaptersBtn = document.getElementById("copy-chapters");

  const themeButtons = Array.from(document.querySelectorAll(".theme-btn"));

  let selectedFile = null;
  let videoObjectUrl = null;
  let trackObjectUrl = null;
  let currentResult = null;
  let originalSegments = [];
  let workingSegments = [];
  let segmentRows = [];
  let syncTimer = null;
  let whisperWorker = null;

  /* -------------------- Theme (Zilver / Studio Dark / Auto) -------------------- */
  function applyTheme(value, { persist = true } = {}) {
    const valid = value === "light" || value === "dark" ? value : "light dark";
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = valid;
    themeButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.theme === valid));
    });
    if (persist) {
      try {
        if (valid === "light dark") {
          localStorage.removeItem(THEME_STORAGE_KEY);
        } else {
          localStorage.setItem(THEME_STORAGE_KEY, valid);
        }
      } catch {}
    }
  }

  themeButtons.forEach((btn) => {
    btn.addEventListener("click", () => applyTheme(btn.dataset.theme));
  });

  window.addEventListener("storage", (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      applyTheme(e.newValue || "light dark", { persist: false });
    }
  });

  try {
    applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || "light dark", { persist: false });
  } catch {
    applyTheme("light dark", { persist: false });
  }

  /* -------------------- Formatting & Client-side Export Builders -------------------- */
  function formatFileSize(bytes) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatMMSS(seconds) {
    const safe = Math.max(0, Math.floor(Number(seconds) || 0));
    const mins = String(Math.floor(safe / 60)).padStart(2, "0");
    const secs = String(safe % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  }

  function formatTimestamp(seconds, isVtt) {
    const safe = Math.max(0, Number(seconds) || 0);
    const totalMs = Math.round(safe * 1000);
    const hours = String(Math.floor(totalMs / 3600000)).padStart(2, "0");
    const mins = String(Math.floor((totalMs % 3600000) / 60000)).padStart(2, "0");
    const secs = String(Math.floor((totalMs % 60000) / 1000)).padStart(2, "0");
    const ms = String(totalMs % 1000).padStart(3, "0");
    return `${hours}:${mins}:${secs}${isVtt ? "." : ","}${ms}`;
  }

  function formatAssTime(seconds) {
    const safe = Math.max(0, Number(seconds) || 0);
    const totalCs = Math.round(safe * 100);
    const hours = Math.floor(totalCs / 360000);
    const mins = String(Math.floor((totalCs % 360000) / 6000)).padStart(2, "0");
    const secs = String(Math.floor((totalCs % 6000) / 100)).padStart(2, "0");
    const cs = String(totalCs % 100).padStart(2, "0");
    return `${hours}:${mins}:${secs}.${cs}`;
  }

  function buildSrtFromSegments(segments) {
    return (
      segments
        .map(
          (seg, idx) =>
            `${idx + 1}\n${formatTimestamp(seg.start, false)} --> ${formatTimestamp(seg.end, false)}\n${seg.text}`
        )
        .join("\n\n") + (segments.length ? "\n" : "")
    );
  }

  function buildVttFromSegments(segments) {
    const lines = ["WEBVTT", ""];
    segments.forEach((seg) => {
      lines.push(`${formatTimestamp(seg.start, true)} --> ${formatTimestamp(seg.end, true)}`);
      lines.push(seg.text);
      lines.push("");
    });
    return lines.join("\n");
  }

  function buildAssFromSegments(segments) {
    const lines = [
      "[Script Info]",
      "ScriptType: v4.00+",
      "PlayResX: 1280",
      "PlayResY: 720",
      "WrapStyle: 0",
      "ScaledBorderAndShadow: yes",
      "",
      "[V4+ Styles]",
      "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
      "Style: Default,Segoe UI,22,&H00FFFFFF,&H000000FF,&H00121212,&H80000000,-1,0,0,0,100,100,0,0,1,2.2,1.2,2,48,48,26,1",
      "",
      "[Events]",
      "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ];
    segments.forEach((seg) => {
      const escaped = String(seg.text || "")
        .replace(/\\/g, "\\\\")
        .replace(/\{/g, "\\{")
        .replace(/\}/g, "\\}")
        .replace(/\r?\n+/g, "\\N")
        .trim();
      lines.push(
        `Dialogue: 0,${formatAssTime(seg.start)},${formatAssTime(Math.max(seg.end, seg.start + 0.3))},Default,,0,0,0,,${escaped}`
      );
    });
    return lines.join("\n") + "\n";
  }

  function buildPlainTextFromSegments(segments) {
    return segments.map((seg) => `[${formatMMSS(seg.start)}] ${seg.text}`).join("\n") + (segments.length ? "\n" : "");
  }

  function buildJsonFromSegments(segments) {
    return (
      JSON.stringify(
        {
          app: "VideoScribe Studio (Web · Whisper AI)",
          source_file: selectedFile ? selectedFile.name : "",
          language: (currentResult && currentResult.language) || "nl",
          segment_count: segments.length,
          segments,
        },
        null,
        2
      ) + "\n"
    );
  }

  function buildYouTubeChapters(segments) {
    if (!segments.length) return "";
    const step = Math.max(1, Math.ceil(segments.length / 6));
    const chapters = [];
    for (let i = 0; i < segments.length; i += step) {
      const seg = segments[i];
      const snippet = seg.text.replace(/[.!?]+$/, "").slice(0, 62).trim();
      chapters.push(`${formatMMSS(i === 0 ? 0 : seg.start)} ${snippet}`);
    }
    return chapters.join("\n");
  }

  function generateDemoSegments(filename, durationSeconds) {
    const total = Math.max(6, Number(durationSeconds) > 0 ? Number(durationSeconds) : 16);
    const step = total / 4;
    const stem = (filename || "video").replace(/\.[^.]+$/, "") || "video";
    const lines = [
      `Welkom bij de client-side demo van ${stem}.`,
      "Deze webversie draait 100% in je browser zonder enige server-upload.",
      "Klik op een tijdcode links om direct naar dat moment in de video te springen.",
      "Bewerk een regel inline en exporteer daarna direct naar .srt, .vtt, .txt of .json.",
    ];
    return lines.map((text, idx) => {
      const start = Number((idx * step).toFixed(2));
      const rawEnd = Math.min(total, (idx + 1) * step - 0.15);
      const end = Number((rawEnd > start ? rawEnd : start + 1).toFixed(2));
      return { start, end, text };
    });
  }

  /* -------------------- UI Helpers -------------------- */
  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
    videoInput.setAttribute("aria-invalid", "true");
  }

  function clearError() {
    errorBox.textContent = "";
    errorBox.hidden = true;
    videoInput.removeAttribute("aria-invalid");
  }

  function showStatus(message) {
    statusBox.textContent = message;
    statusBox.hidden = !message;
  }

  function setProgress(pct, label) {
    if (pct === null) {
      progressWrap.hidden = true;
      return;
    }
    progressWrap.hidden = false;
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    progressBar.value = clamped;
    progressPct.textContent = `${clamped}%`;
    if (label) progressLabel.textContent = label;
  }

  function setExportEnabled(enabled) {
    downloadSrtBtn.disabled = !enabled;
    downloadVttBtn.disabled = !enabled;
    downloadAssBtn.disabled = !enabled;
    downloadTxtBtn.disabled = !enabled;
    downloadJsonBtn.disabled = !enabled;
    copyTxtBtn.disabled = !enabled;
    copyChaptersBtn.disabled = !enabled;
  }

  function validateFile(file) {
    if (!file) return "Kies eerst een videobestand.";
    const lowerName = file.name.toLowerCase();
    const hasValidExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    if (!hasValidExt) {
      return `Bestandstype van '${file.name}' wordt niet ondersteund. Gebruik: ${ALLOWED_EXTENSIONS.join(", ")}.`;
    }
    if (file.size === 0) return "Dit videobestand is leeg (0 bytes).";
    if (file.size > MAX_MB * 1024 * 1024) {
      return (
        `Bestand is te groot voor de browser-versie (${formatFileSize(file.size)}). ` +
        `Gebruik een video tot maximaal ${MAX_MB} MB voor vlotte verwerking in het browsergeheugen.`
      );
    }
    return null;
  }

  function updateEngineKpi() {
    const checked = form.querySelector('input[name="mode"]:checked');
    const val = checked ? checked.value : "whisper-local";
    if (val === "whisper-local") {
      kpiEngine.textContent = "WHISPER LOKAAL";
      kpiEngineSub.textContent = "WebGPU / WASM · 100% privé";
    } else {
      kpiEngine.textContent = "SNELLE DEMO";
      kpiEngineSub.textContent = "Direct testen zonder modeldownload";
    }
  }

  function initBrowserBadge() {
    const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
    apiBadge.classList.add("is-ready");
    apiBadgeText.textContent = hasWebGpu
      ? `100% Browser · Whisper WebGPU klaar · max ${MAX_MB} MB`
      : `100% Browser · Whisper WASM klaar · max ${MAX_MB} MB`;
  }

  form.querySelectorAll('input[name="mode"]').forEach((radio) => {
    radio.addEventListener("change", updateEngineKpi);
  });

  /* -------------------- Video Preview & 16 kHz Browser Audio Extraction -------------------- */
  function attachVideoPreview(file) {
    if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    videoObjectUrl = URL.createObjectURL(file);
    videoPlayer.src = videoObjectUrl;
    videoPlayer.classList.add("has-video");
    playerEmpty.hidden = true;
    stageLed.classList.add("is-ready");
    stageLed.classList.remove("is-active");

    const sizeLabel = formatFileSize(file.size);
    fileSummary.textContent = `${file.name} (${sizeLabel})`;
    kpiFile.textContent = file.name;
    kpiFileSub.textContent = `${sizeLabel} · klaar voor browser-transcriptie`;
  }

  videoPlayer.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(videoPlayer.duration) && videoPlayer.duration > 0) {
      stageDuration.textContent = formatMMSS(videoPlayer.duration);
      if (selectedFile) {
        kpiFileSub.textContent = `${formatFileSize(selectedFile.size)} · duur ${formatMMSS(videoPlayer.duration)}`;
      }
    }
  });

  videoPlayer.addEventListener("play", () => {
    stageLed.classList.add("is-active");
  });

  videoPlayer.addEventListener("pause", () => {
    stageLed.classList.remove("is-active");
  });

  videoPlayer.addEventListener("ended", () => {
    stageLed.classList.remove("is-active");
  });

  async function extractAudio16kHz(file) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      throw new Error("Je browser ondersteunt geen Web Audio API voor audio-extractie.");
    }
    const arrayBuffer = await file.arrayBuffer();
    const audioCtx = new AudioCtx();
    let decoded;
    try {
      decoded = await audioCtx.decodeAudioData(arrayBuffer);
    } catch {
      throw new Error(
        "Geen leesbaar audiospoor gevonden in dit videobestand. Controleer of de video geluid bevat " +
          "en gebruik bij voorkeur een standaard MP4 (AAC) of WebM (Opus) bestand."
      );
    } finally {
      await audioCtx.close().catch(() => {});
    }

    if (!decoded || decoded.numberOfChannels === 0 || !Number.isFinite(decoded.duration) || decoded.duration <= 0) {
      throw new Error("Deze video bevat geen bruikbaar audiospoor om te transcriberen.");
    }

    const targetRate = 16000;
    const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offlineCtx = new OfflineAudioContext(1, targetLength, targetRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);
    const rendered = await offlineCtx.startRendering();
    const samples = rendered.getChannelData(0);
    if (!samples || samples.length === 0) {
      throw new Error("Audio-extractie leverde geen geluidsdata op.");
    }
    return {
      samples,
      duration: decoded.duration,
    };
  }

  function runWhisperInWorker(samples, language, duration) {
    return new Promise((resolve, reject) => {
      if (!whisperWorker) {
        whisperWorker = new Worker("./whisper-worker.js", { type: "module" });
      }
      const handleMessage = (event) => {
        const msg = event.data || {};
        if (msg.status === "loading" || msg.status === "progress" || msg.status === "transcribing") {
          setProgress(msg.progress ?? 50, msg.message || "Bezig…");
        } else if (msg.status === "info") {
          showStatus(msg.message);
        } else if (msg.status === "complete") {
          cleanup();
          resolve(msg);
        } else if (msg.status === "error") {
          cleanup();
          reject(new Error(msg.error || "Whisper transcriptie mislukt."));
        }
      };
      const handleError = (err) => {
        cleanup();
        whisperWorker = null;
        reject(
          new Error(
            err?.message ||
              "Kon de lokale Whisper AI-worker niet starten. Controleer je internetverbinding of adblocker, of probeer 'Snelle demo'."
          )
        );
      };
      const cleanup = () => {
        if (!whisperWorker) return;
        whisperWorker.removeEventListener("message", handleMessage);
        whisperWorker.removeEventListener("error", handleError);
      };

      whisperWorker.addEventListener("message", handleMessage);
      whisperWorker.addEventListener("error", handleError);
      whisperWorker.postMessage({ audio: samples, language, duration });
    });
  }

  /* -------------------- Live Subtitles & Editor Sync -------------------- */
  function clearTrack() {
    videoPlayer.querySelectorAll("track").forEach((node) => node.remove());
    if (trackObjectUrl) {
      URL.revokeObjectURL(trackObjectUrl);
      trackObjectUrl = null;
    }
  }

  function attachSubtitles(vttContent, langCode) {
    clearTrack();
    const blob = new Blob([vttContent], { type: "text/vtt;charset=utf-8" });
    trackObjectUrl = URL.createObjectURL(blob);
    const track = document.createElement("track");
    track.kind = "captions";
    track.label = langCode === "en" ? "English" : "Nederlands";
    track.srclang = langCode === "auto" ? "nl" : langCode;
    track.src = trackObjectUrl;
    track.default = true;
    videoPlayer.appendChild(track);
    if (videoPlayer.textTracks && videoPlayer.textTracks[0]) {
      videoPlayer.textTracks[0].mode = "showing";
    }
  }

  function updateMetricsUI() {
    let editedCount = 0;
    segmentRows.forEach(({ row, idx }) => {
      const changed =
        workingSegments[idx] &&
        originalSegments[idx] &&
        workingSegments[idx].text !== originalSegments[idx].text;
      row.classList.toggle("is-edited", Boolean(changed));
      if (changed) editedCount += 1;
    });

    const totalWords = workingSegments
      .map((s) => s.text)
      .join(" ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;

    kpiSegments.textContent = `${workingSegments.length} REGELS`;
    kpiWords.textContent = `${totalWords} woorden`;
    editCounter.textContent = editedCount === 1 ? "1 regel aangepast" : `${editedCount} regels aangepast`;
    kpiEdits.textContent = editedCount === 0 ? "ORIGINEEL" : `${editedCount} AANGEPAST`;
    revertEditsBtn.disabled = editedCount === 0;
  }

  function rebuildOutputs({ immediateTrack = false } = {}) {
    if (!currentResult) return;
    currentResult.segments = workingSegments.map((seg) => ({ ...seg }));
    currentResult.srt = buildSrtFromSegments(workingSegments);
    currentResult.vtt = buildVttFromSegments(workingSegments);
    currentResult.txt = buildPlainTextFromSegments(workingSegments);
    updateMetricsUI();

    const syncTrack = () => {
      attachSubtitles(currentResult.vtt, currentResult.language || "nl");
    };
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    if (immediateTrack) {
      syncTrack();
    } else {
      syncTimer = setTimeout(syncTrack, 250);
    }
  }

  function applySearchFilter() {
    const q = searchInput.value.trim().toLowerCase();
    if (!q) {
      segmentRows.forEach(({ row }) => {
        row.hidden = false;
      });
      searchCount.hidden = true;
      return;
    }
    let matches = 0;
    segmentRows.forEach(({ row, idx }) => {
      const hit = workingSegments[idx].text.toLowerCase().includes(q);
      row.hidden = !hit;
      if (hit) matches += 1;
    });
    searchCount.textContent = `${matches} / ${segmentRows.length}`;
    searchCount.hidden = false;
  }

  function renderTranscript(result) {
    currentResult = { ...result };
    originalSegments = result.segments.map((seg) => ({ ...seg }));
    workingSegments = result.segments.map((seg) => ({ ...seg }));
    transcriptList.replaceChildren();
    segmentRows = [];
    searchInput.value = "";
    searchCount.hidden = true;

    transcriptNote.textContent = result.note || "";
    transcriptNote.hidden = !result.note;
    transcriptMeta.textContent = `${workingSegments.length} regels · motor: ${result.mode} · model: ${result.model}`;

    workingSegments.forEach((seg, idx) => {
      const li = document.createElement("li");
      li.className = "segment-row";

      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "segment-jump-btn";
      jumpBtn.textContent = `${formatMMSS(seg.start)}–${formatMMSS(seg.end)}`;
      jumpBtn.setAttribute("aria-label", `Spring naar ${formatMMSS(seg.start)}`);
      jumpBtn.addEventListener("click", () => {
        if (videoPlayer.classList.contains("has-video")) {
          videoPlayer.currentTime = seg.start;
          videoPlayer.play().catch(() => {});
        }
        highlightSegment(seg.start);
      });

      const editor = document.createElement("textarea");
      editor.className = "segment-editor";
      editor.rows = 2;
      editor.value = seg.text;
      editor.setAttribute(
        "aria-label",
        `Bewerk ondertitelregel ${idx + 1} (${formatMMSS(seg.start)} tot ${formatMMSS(seg.end)})`
      );
      editor.addEventListener("input", () => {
        workingSegments[idx].text = editor.value.replace(/\s*\n+\s*/g, " ").trim();
        rebuildOutputs({ immediateTrack: false });
      });

      li.append(jumpBtn, editor);
      transcriptList.appendChild(li);
      segmentRows.push({ row: li, editor, idx, start: seg.start, end: seg.end });
    });

    const hasSegments = workingSegments.length > 0;
    transcriptEmpty.hidden = hasSegments;
    editorToolbar.hidden = !hasSegments;
    setExportEnabled(hasSegments);
    if (hasSegments) {
      rebuildOutputs({ immediateTrack: true });
    }
  }

  function highlightSegment(currentTime) {
    segmentRows.forEach(({ row, start, end }) => {
      const active = currentTime >= start && currentTime <= end;
      row.classList.toggle("is-active", active);
      if (active) {
        row.setAttribute("aria-current", "true");
      } else {
        row.removeAttribute("aria-current");
      }
    });
  }

  function downloadFile(content, extension, mimeType) {
    const baseName = selectedFile ? selectedFile.name.replace(/\.[^.]+$/, "") : "transcriptie";
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${baseName}.${extension}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  /* -------------------- Events -------------------- */
  function handleSelectedFile(file) {
    clearError();
    const error = validateFile(file);
    if (error) {
      selectedFile = null;
      showError(error);
      return;
    }
    selectedFile = file;
    attachVideoPreview(file);
    showStatus("Video geladen in je browser. Druk op 'Start AI-transcriptie' — er wordt niets geüpload.");
  }

  videoInput.addEventListener("change", () => {
    const file = videoInput.files && videoInput.files[0];
    if (file) handleSelectedFile(file);
  });

  ["dragenter", "dragover"].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add("is-dragover");
    });
  });

  ["dragleave", "drop"].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-dragover");
    });
  });

  dropzone.addEventListener("drop", (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleSelectedFile(file);
  });

  videoPlayer.addEventListener("timeupdate", () => {
    if (segmentRows.length > 0) highlightSegment(videoPlayer.currentTime);
  });

  searchInput.addEventListener("input", applySearchFilter);

  replaceAllBtn.addEventListener("click", () => {
    const query = findInput.value;
    const replacement = replaceInput.value;
    if (!query) {
      showError("Vul eerst een woord in bij 'Fout woord' om te vervangen.");
      findInput.focus();
      return;
    }
    clearError();
    let changedRows = 0;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "gi");

    workingSegments.forEach((seg, idx) => {
      const updated = seg.text.replace(pattern, replacement);
      if (updated !== seg.text) {
        seg.text = updated;
        segmentRows[idx].editor.value = updated;
        changedRows += 1;
      }
    });

    if (changedRows === 0) {
      showStatus(`'${query}' niet gevonden in het transcript.`);
      return;
    }
    rebuildOutputs({ immediateTrack: true });
    showStatus(`'${query}' vervangen door '${replacement}' in ${changedRows} regel(s).`);
  });

  revertEditsBtn.addEventListener("click", () => {
    workingSegments = originalSegments.map((seg) => ({ ...seg }));
    segmentRows.forEach(({ editor, idx }) => {
      editor.value = workingSegments[idx].text;
    });
    rebuildOutputs({ immediateTrack: true });
    showStatus("Alle handmatige aanpassingen teruggezet naar het originele transcript.");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearError();

    const formData = new FormData(form);
    const lang = String(formData.get("language") || "nl");
    const mode = String(formData.get("mode") || "whisper-local");
    const file = selectedFile || (videoInput.files && videoInput.files[0]);

    if (mode === "demo") {
      const duration =
        Number.isFinite(videoPlayer.duration) && videoPlayer.duration > 0 ? videoPlayer.duration : 16;
      const demoSegments = generateDemoSegments(file ? file.name : "demo_video.mp4", duration);
      renderTranscript({
        mode: "demo-client",
        model: "client-side demo",
        language: lang,
        note: "Demo-modus actief (100% client-side): voorbeeldregels gegenereerd om de speler, inline editor en exports direct te testen.",
        segment_count: demoSegments.length,
        segments: demoSegments,
      });
      showStatus(`Klaar! ${demoSegments.length} demo-regels geladen (geen netwerkverkeer).`);
      return;
    }

    const validationError = validateFile(file);
    if (validationError) {
      showError(validationError);
      videoInput.focus();
      return;
    }

    submitBtn.disabled = true;

    try {
      showStatus("Stap 1/2: Audio wordt in je browser uit de video gehaald (16 kHz)…");
      setProgress(15, "Audio-spoor decoderen in browser…");
      const { samples, duration } = await extractAudio16kHz(file);

      showStatus("Stap 2/2: Lokale Whisper AI verwerkt de spraak (100% privé op jouw apparaat)…");
      const whisperResult = await runWhisperInWorker(samples, lang, duration);
      setProgress(100, "Klaar!");

      renderTranscript({
        mode: `whisper-${whisperResult.device}`,
        model: whisperResult.model,
        language: lang,
        note: `Getranscribeerd met lokale Whisper AI (${whisperResult.device.toUpperCase()}) in je browser — geen server-upload en 100% privé.`,
        segment_count: whisperResult.segments.length,
        segments: whisperResult.segments,
      });
      showStatus(`Gelukt! ${whisperResult.segments.length} ondertitelregels gemaakt met lokale Whisper AI.`);
    } catch (err) {
      showStatus("");
      showError(err.message || "Verwerken van de video is mislukt.");
    } finally {
      submitBtn.disabled = false;
      setTimeout(() => setProgress(null), 900);
    }
  });

  resetBtn.addEventListener("click", () => {
    selectedFile = null;
    currentResult = null;
    originalSegments = [];
    workingSegments = [];
    videoInput.value = "";
    searchInput.value = "";
    searchCount.hidden = true;
    findInput.value = "";
    replaceInput.value = "";
    clearError();
    showStatus("");
    setProgress(null);
    clearTrack();
    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
      videoObjectUrl = null;
    }
    videoPlayer.removeAttribute("src");
    videoPlayer.load();
    videoPlayer.classList.remove("has-video");
    playerEmpty.hidden = false;
    stageLed.classList.remove("is-ready", "is-active");
    stageDuration.textContent = "00:00";
    fileSummary.textContent = `Kies of sleep een video (.mp4, .webm, .mov, .m4v, .mkv · max. ${MAX_MB} MB)`;
    kpiFile.textContent = "GEEN TAPE";
    kpiFileSub.textContent = `MP4, WebM, MOV, MKV (max. ${MAX_MB} MB)`;
    kpiSegments.textContent = "0 REGELS";
    kpiWords.textContent = "0 woorden";
    kpiEdits.textContent = "ORIGINEEL";
    transcriptList.replaceChildren();
    segmentRows = [];
    transcriptEmpty.hidden = false;
    editorToolbar.hidden = true;
    transcriptNote.hidden = true;
    transcriptMeta.textContent = "Klik op een tijdcode-toets om te springen, of bewerk regels direct inline.";
    setExportEnabled(false);
  });

  downloadSrtBtn.addEventListener("click", () => {
    if (currentResult) downloadFile(currentResult.srt, "srt", "text/plain;charset=utf-8");
  });

  downloadVttBtn.addEventListener("click", () => {
    if (currentResult) downloadFile(currentResult.vtt, "vtt", "text/vtt;charset=utf-8");
  });

  downloadAssBtn.addEventListener("click", () => {
    if (workingSegments.length) downloadFile(buildAssFromSegments(workingSegments), "ass", "text/plain;charset=utf-8");
  });

  downloadTxtBtn.addEventListener("click", () => {
    if (currentResult) downloadFile(currentResult.txt, "txt", "text/plain;charset=utf-8");
  });

  downloadJsonBtn.addEventListener("click", () => {
    if (workingSegments.length) {
      downloadFile(buildJsonFromSegments(workingSegments), "json", "application/json;charset=utf-8");
    }
  });

  copyTxtBtn.addEventListener("click", async () => {
    if (!currentResult) return;
    try {
      await navigator.clipboard.writeText(currentResult.txt);
      showStatus("Bewerkte transcriptie gekopieerd naar je klembord.");
    } catch {
      showError("Kopiëren naar klembord werd geblokkeerd door de browser.");
    }
  });

  copyChaptersBtn.addEventListener("click", async () => {
    if (!workingSegments.length) return;
    const chapters = buildYouTubeChapters(workingSegments);
    try {
      await navigator.clipboard.writeText(chapters);
      showStatus("YouTube-hoofdstukken gekopieerd naar je klembord.");
    } catch {
      showError("Kopiëren naar klembord werd geblokkeerd door de browser.");
    }
  });

  initBrowserBadge();
  updateEngineKpi();
})();
