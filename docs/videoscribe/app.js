(() => {
  "use strict";

  const ALLOWED_EXTENSIONS = [".mp4", ".webm", ".mov", ".m4v", ".mkv"];
  const MAX_MB = 1024; // 1 GB dankzij hybride FFmpeg.wasm WORKERFS audio-extractie
  const FFMPEG_THRESHOLD_BYTES = 45 * 1024 * 1024;
  const BROWSER_FALLBACK_MAX_BYTES = 250 * 1024 * 1024;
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

  const openExportBtn = document.getElementById("open-export-btn");
  const downloadSrtBtn = document.getElementById("download-srt");
  const downloadVttBtn = document.getElementById("download-vtt");
  const downloadAssBtn = document.getElementById("download-ass");
  const downloadTxtBtn = document.getElementById("download-txt");
  const downloadJsonBtn = document.getElementById("download-json");
  const copyTxtBtn = document.getElementById("copy-txt");
  const copyChaptersBtn = document.getElementById("copy-chapters");

  const exportDialog = document.getElementById("export-dialog");
  const videoExportForm = document.getElementById("video-export-form");
  const burnStyleGroup = document.getElementById("burn-style-group");
  const exportStylePreset = document.getElementById("export-style-preset");
  const exportPosition = document.getElementById("export-position");
  const exportFontSize = document.getElementById("export-font-size");
  const exportProgressWrap = document.getElementById("export-progress-wrap");
  const exportProgressBar = document.getElementById("export-progress-bar");
  const exportProgressLabel = document.getElementById("export-progress-label");
  const exportProgressPct = document.getElementById("export-progress-pct");
  const exportError = document.getElementById("export-error");
  const exportStatus = document.getElementById("export-status");
  const startVideoExportBtn = document.getElementById("start-video-export-btn");
  const exportDownloadLink = document.getElementById("export-download-link");

  const themeButtons = Array.from(document.querySelectorAll(".theme-btn"));

  let selectedFile = null;
  let videoObjectUrl = null;
  let trackObjectUrl = null;
  let exportObjectUrl = null;
  let currentResult = null;
  let originalSegments = [];
  let workingSegments = [];
  let segmentRows = [];
  let syncTimer = null;
  let whisperWorker = null;
  let ffmpegWorker = null;
  let ffmpegReqSeq = 0;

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

  /* -------------------- Dialog light-dismiss fallback -------------------- */
  if (!("closedBy" in HTMLDialogElement.prototype) && exportDialog) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    exportDialog.addEventListener("pointerdown", (e) => {
      pressedOutside = isOutside(e, exportDialog);
    });
    exportDialog.addEventListener("pointerup", (e) => {
      if (pressedOutside && isOutside(e, exportDialog)) {
        exportDialog.close();
      }
    });
  }

  if (exportDialog) {
    exportDialog.addEventListener("close", () => {
      exportDialog.returnValue = "";
    });
  }

  /* -------------------- Formatting & Client-side Export Builders -------------------- */
  function formatFileSize(bytes) {
    const mb = bytes / (1024 * 1024);
    if (mb >= 1024) {
      return `${(mb / 1024).toFixed(2)} GB`;
    }
    return `${mb.toFixed(1)} MB`;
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

  function buildAssFromSegments(segments, presetKey = "classic", fontSize = 22, position = "bottom") {
    const presets = {
      classic: { primary: "&H00FFFFFF", outline: "&H00121212", back: "&H80000000", borderStyle: 1, outlineW: 2.2, shadow: 1.2 },
      cinema: { primary: "&H00F8FAFC", outline: "&HBF0A0C10", back: "&HBF0A0C10", borderStyle: 3, outlineW: 6, shadow: 0 },
      amber: { primary: "&H003BD6FF", outline: "&H000D0D0D", back: "&H88000000", borderStyle: 1, outlineW: 2.4, shadow: 1.5 },
    };
    const p = presets[presetKey] || presets.classic;
    const align = position === "top" ? 8 : 2;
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
      `Style: Default,Segoe UI,${fontSize},${p.primary},&H000000FF,${p.outline},${p.back},-1,0,0,0,100,100,0,0,${p.borderStyle},${p.outlineW},${p.shadow},${align},48,48,26,1`,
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
      "Bewerk een regel inline en exporteer daarna je video of ondertitels via Exporteer Video.",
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

  function setExportProgress(pct, label) {
    if (pct === null) {
      exportProgressWrap.hidden = true;
      return;
    }
    exportProgressWrap.hidden = false;
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    exportProgressBar.value = clamped;
    exportProgressPct.textContent = `${clamped}%`;
    if (label) exportProgressLabel.textContent = label;
  }

  function setExportEnabled(enabled) {
    openExportBtn.disabled = !enabled;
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
        `Bestand is te groot voor de webversie (${formatFileSize(file.size)}). ` +
        `Maximaal 1 GB (${MAX_MB} MB) op desktop (op mobiel bij voorkeur tot ~200 MB).`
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
      ? "100% Browser · Whisper WebGPU + FFmpeg.wasm · max 1 GB"
      : "100% Browser · Whisper WASM + FFmpeg.wasm · max 1 GB";
  }

  form.querySelectorAll('input[name="mode"]').forEach((radio) => {
    radio.addEventListener("change", updateEngineKpi);
  });

  /* -------------------- Shared FFmpeg.wasm Worker RPC -------------------- */
  function runFfmpegWorkerRequest(payload, onProgress) {
    return new Promise((resolve, reject) => {
      if (!ffmpegWorker) {
        ffmpegWorker = new Worker("./ffmpeg-audio-worker.js", { type: "module" });
      }
      const requestId = ++ffmpegReqSeq;

      const handleMessage = (event) => {
        const msg = event.data || {};
        if (msg.requestId && msg.requestId !== requestId) return;
        if (msg.status === "loading" || msg.status === "extracting" || msg.status === "exporting") {
          if (onProgress) onProgress(msg.progress ?? 20, msg.message || "Bezig…");
        } else if (msg.status === "complete") {
          cleanup();
          resolve(msg);
        } else if (msg.status === "error") {
          cleanup();
          reject(new Error(msg.error || "FFmpeg.wasm verwerking mislukt."));
        }
      };
      const handleError = (err) => {
        cleanup();
        ffmpegWorker = null;
        reject(new Error(err?.message || "Kon FFmpeg.wasm worker niet laden."));
      };
      const cleanup = () => {
        if (!ffmpegWorker) return;
        ffmpegWorker.removeEventListener("message", handleMessage);
        ffmpegWorker.removeEventListener("error", handleError);
      };

      ffmpegWorker.addEventListener("message", handleMessage);
      ffmpegWorker.addEventListener("error", handleError);
      ffmpegWorker.postMessage({ ...payload, requestId });
    });
  }

  /* -------------------- Video Preview & 16 kHz Hybride Audio Extraction -------------------- */
  function attachVideoPreview(file) {
    if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    videoObjectUrl = URL.createObjectURL(file);
    videoPlayer.src = videoObjectUrl;
    videoPlayer.classList.add("has-video");
    playerEmpty.hidden = true;
    stageLed.classList.add("is-ready");
    stageLed.classList.remove("is-active");

    const sizeLabel = formatFileSize(file.size);
    const largeTag = file.size > FFMPEG_THRESHOLD_BYTES ? " · FFmpeg.wasm WORKERFS" : "";
    fileSummary.textContent = `${file.name} (${sizeLabel}${largeTag})`;
    kpiFile.textContent = file.name;
    kpiFileSub.textContent = `${sizeLabel}${largeTag}`;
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

  async function extractAudioWithFfmpegWorker(file) {
    const res = await runFfmpegWorkerRequest({ action: "extract-audio", file }, (pct, message) => {
      const mapped = Math.max(5, Math.min(48, Math.round(pct * 0.48)));
      setProgress(mapped, message);
    });
    return { samples: res.samples, duration: res.duration };
  }

  async function extractAudioInBrowser(file) {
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

  async function extractAudio16kHz(file) {
    if (file.size > FFMPEG_THRESHOLD_BYTES) {
      try {
        return await extractAudioWithFfmpegWorker(file);
      } catch (ffmpegErr) {
        if (file.size <= BROWSER_FALLBACK_MAX_BYTES) {
          showStatus("FFmpeg.wasm niet beschikbaar — probeert directe browser-audio decodering…");
          return extractAudioInBrowser(file);
        }
        throw ffmpegErr;
      }
    }
    try {
      return await extractAudioInBrowser(file);
    } catch {
      showStatus("Browser kon dit audioformaat niet direct decoderen — schakelt over op FFmpeg.wasm…");
      return extractAudioWithFfmpegWorker(file);
    }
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
      whisperWorker.postMessage({ audio: samples, language, duration }, [samples.buffer]);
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

  function triggerBlobDownload(blob, downloadName) {
    if (exportObjectUrl) URL.revokeObjectURL(exportObjectUrl);
    exportObjectUrl = URL.createObjectURL(blob);
    exportDownloadLink.href = exportObjectUrl;
    exportDownloadLink.download = downloadName;
    exportDownloadLink.hidden = false;

    const link = document.createElement("a");
    link.href = exportObjectUrl;
    link.download = downloadName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  /* -------------------- 100% Browser Video + Subtitle Export Studio -------------------- */
  function updateSubtitleStyleVisibility() {
    const selectedMode = videoExportForm.querySelector('input[name="subtitleMode"]:checked');
    const isBurn = !selectedMode || selectedMode.value === "burn";
    burnStyleGroup.hidden = !isBurn;
  }

  videoExportForm.querySelectorAll('input[name="subtitleMode"]').forEach((radio) => {
    radio.addEventListener("change", updateSubtitleStyleVisibility);
  });
  updateSubtitleStyleVisibility();

  function wrapSubtitleLines(ctx, text, maxWidth) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
    return lines.slice(0, 3);
  }

  async function exportBurnedVideoInBrowser(videoFormat, stylePreset, position, fontSize) {
    if (!selectedFile || !videoObjectUrl) {
      throw new Error("Laad eerst een echt videobestand in voordat je een video exporteert.");
    }
    if (typeof MediaRecorder === "undefined") {
      throw new Error("Je browser ondersteunt geen MediaRecorder voor ingebrande video-export. Kies 'Ondertitelspoor'.");
    }

    const preferMp4 = videoFormat === "mp4";
    const candidates = preferMp4
      ? ["video/mp4;codecs=avc1,mp4a.40.2", "video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"]
      : ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"];
    const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || "video/webm";
    const recExt = mimeType.includes("mp4") ? "mp4" : "webm";

    const offVideo = document.createElement("video");
    offVideo.src = videoObjectUrl;
    offVideo.playsInline = true;
    offVideo.preload = "auto";
    await new Promise((res, rej) => {
      offVideo.onloadedmetadata = res;
      offVideo.onerror = () => rej(new Error("Kon de video niet openen voor ingebrande export."));
    });

    const canvas = document.createElement("canvas");
    canvas.width = offVideo.videoWidth || 1280;
    canvas.height = offVideo.videoHeight || 720;
    const ctx = canvas.getContext("2d");

    const canvasStream = canvas.captureStream(30);
    let audioCtx = null;
    let audioTracks = [];
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        if (audioCtx.state === "suspended") {
          await audioCtx.resume();
        }
        const srcNode = audioCtx.createMediaElementSource(offVideo);
        const destNode = audioCtx.createMediaStreamDestination();
        srcNode.connect(destNode);
        audioTracks = destNode.stream.getAudioTracks();
      }
    } catch {
      if (typeof offVideo.captureStream === "function") {
        audioTracks = offVideo.captureStream().getAudioTracks();
      }
    }

    const combined = new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]);
    const chunks = [];
    const recorder = new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 4_500_000 });
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const renderCurrentFrame = () => {
      ctx.drawImage(offVideo, 0, 0, canvas.width, canvas.height);
      const t = offVideo.currentTime;
      const seg = workingSegments.find((s) => t >= s.start && t <= s.end);
      if (seg && seg.text) {
        const px = Math.max(18, Math.round((fontSize / 720) * canvas.height * 1.45));
        const lineHeight = Math.round(px * 1.32);
        ctx.font = `700 ${px}px "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const maxW = canvas.width * 0.86;
        const lines = wrapSubtitleLines(ctx, seg.text, maxW);
        const blockHeight = lines.length * lineHeight;
        const baseY =
          position === "top"
            ? canvas.height * 0.08 + lineHeight / 2
            : canvas.height * 0.9 - blockHeight + lineHeight / 2;

        if (stylePreset === "cinema") {
          const widest = Math.min(
            maxW,
            Math.max(...lines.map((l) => ctx.measureText(l).width)) + px * 1.2
          );
          ctx.fillStyle = "rgba(10, 12, 16, 0.82)";
          ctx.fillRect((canvas.width - widest) / 2, baseY - lineHeight * 0.55, widest, blockHeight + px * 0.28);
        }

        ctx.lineWidth = Math.max(3, px * 0.16);
        ctx.lineJoin = "round";
        ctx.strokeStyle = "#080808";
        ctx.fillStyle = stylePreset === "amber" ? "#ffd63b" : "#ffffff";

        lines.forEach((line, idx) => {
          const y = baseY + idx * lineHeight;
          ctx.strokeText(line, canvas.width / 2, y, maxW);
          ctx.fillText(line, canvas.width / 2, y, maxW);
        });
      }

      if (offVideo.duration > 0) {
        const ratio = Math.min(1, t / offVideo.duration);
        const cap = videoFormat === recExt ? 98 : 54;
        setExportProgress(
          Math.max(4, Math.round(ratio * cap)),
          `Ondertitels inbranden (${formatMMSS(t)} / ${formatMMSS(offVideo.duration)})…`
        );
      }
    };

    const recordedPromise = new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    });

    offVideo.currentTime = 0;
    await new Promise((resolve) => {
      if (offVideo.readyState >= 2) {
        resolve();
      } else {
        offVideo.oncanplay = resolve;
      }
    });
    renderCurrentFrame();

    const frameTicker = setInterval(() => {
      if (!offVideo.ended && !offVideo.paused) {
        renderCurrentFrame();
      }
    }, 33);

    recorder.start(250);
    await offVideo.play();
    try {
      await new Promise((resolve) => {
        offVideo.onended = resolve;
      });
      renderCurrentFrame();
    } finally {
      clearInterval(frameTicker);
    }
    recorder.stop();
    const rawBlob = await recordedPromise;
    if (audioCtx) {
      await audioCtx.close().catch(() => {});
    }

    if (videoFormat === recExt) {
      return { blob: rawBlob, ext: `.${recExt}` };
    }

    // Converteer opgenomen video naar het gekozen doelformaat (MP4, MOV, MKV of WebM) via FFmpeg.wasm
    const conv = await runFfmpegWorkerRequest(
      { action: "convert-video", blob: rawBlob, format: videoFormat },
      (pct, message) => setExportProgress(pct, message)
    );
    return { blob: new Blob([conv.buffer], { type: conv.mime }), ext: conv.ext };
  }

  videoExportForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    exportError.hidden = true;
    exportStatus.hidden = true;
    exportDownloadLink.hidden = true;

    if (!workingSegments.length) {
      exportError.textContent = "Genereer eerst een transcript voordat je exporteert.";
      exportError.hidden = false;
      return;
    }
    if (!selectedFile) {
      exportError.textContent =
        "Geen videobestand geladen (in demo zonder video kun je hieronder wel .srt, .vtt, .ass, .txt en .json downloaden).";
      exportError.hidden = false;
      return;
    }

    const fd = new FormData(videoExportForm);
    const videoFormat = String(fd.get("videoFormat") || "mp4");
    const subtitleMode = String(fd.get("subtitleMode") || "burn");
    const stylePreset = String(exportStylePreset.value || "classic");
    const position = String(exportPosition.value || "bottom");
    const fontSize = Number(exportFontSize.value || 22);
    const baseName = selectedFile.name.replace(/\.[^.]+$/, "") || "video";

    startVideoExportBtn.disabled = true;
    try {
      let outBlob;
      let outExt;
      const suffixTag = subtitleMode === "burn" ? "ingebrand" : "ondertiteld";

      if (subtitleMode === "soft") {
        setExportProgress(5, `FFmpeg.wasm koppelt ondertitelspoor aan ${videoFormat.toUpperCase()}…`);
        const subtitleContent = videoFormat === "webm" ? currentResult.vtt : currentResult.srt;
        const res = await runFfmpegWorkerRequest(
          {
            action: "mux-soft",
            file: selectedFile,
            format: videoFormat,
            subtitleContent,
            language: (currentResult && currentResult.language) || "nl",
          },
          (pct, message) => setExportProgress(pct, message)
        );
        outBlob = new Blob([res.buffer], { type: res.mime });
        outExt = res.ext;
      } else {
        setExportProgress(4, "Realtime inbranden van ondertitels gestart…");
        const burned = await exportBurnedVideoInBrowser(videoFormat, stylePreset, position, fontSize);
        outBlob = burned.blob;
        outExt = burned.ext;
      }

      setExportProgress(100, "Export gereed!");
      const downloadName = `${baseName}_${suffixTag}${outExt}`;
      triggerBlobDownload(outBlob, downloadName);
      exportStatus.textContent =
        subtitleMode === "burn"
          ? `Gelukt! '${downloadName}' (${formatFileSize(outBlob.size)}) is gedownload met permanent ingebrande ondertitels.`
          : `Gelukt! '${downloadName}' (${formatFileSize(outBlob.size)}) is gedownload met schakelbaar ondertitelspoor (zet CC/ondertitels aan in VLC of je speler).`;
      exportStatus.hidden = false;
    } catch (err) {
      const msg = err?.message || "Exporteren van de video is mislukt.";
      exportError.textContent = /memory|oom|allocation/i.test(msg)
        ? `${msg} Tip: bij hele grote video's in browsergeheugen kun je altijd losse .srt/.vtt ondertitels downloaden.`
        : msg;
      exportError.hidden = false;
    } finally {
      startVideoExportBtn.disabled = false;
      setTimeout(() => setExportProgress(null), 1200);
    }
  });

  openExportBtn.addEventListener("click", () => {
    if (!exportDialog) return;
    exportError.hidden = true;
    exportStatus.hidden = true;
    exportDialog.showModal();
  });

  document.querySelectorAll("[data-quick-export]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!currentResult || !workingSegments.length) return;
      const kind = btn.dataset.quickExport;
      if (kind === "srt") {
        downloadFile(currentResult.srt, "srt", "text/plain;charset=utf-8");
      } else if (kind === "vtt") {
        downloadFile(currentResult.vtt, "vtt", "text/vtt;charset=utf-8");
      } else if (kind === "ass") {
        const ass = buildAssFromSegments(
          workingSegments,
          exportStylePreset.value,
          Number(exportFontSize.value || 22),
          exportPosition.value
        );
        downloadFile(ass, "ass", "text/plain;charset=utf-8");
      } else if (kind === "txt") {
        downloadFile(currentResult.txt, "txt", "text/plain;charset=utf-8");
      } else if (kind === "json") {
        downloadFile(buildJsonFromSegments(workingSegments), "json", "application/json;charset=utf-8");
      } else if (kind === "chapters") {
        try {
          await navigator.clipboard.writeText(buildYouTubeChapters(workingSegments));
          exportStatus.textContent = "YouTube-hoofdstukken gekopieerd naar je klembord.";
          exportStatus.hidden = false;
        } catch {
          exportError.textContent = "Kopiëren naar klembord werd geblokkeerd door de browser.";
          exportError.hidden = false;
        }
      }
    });
  });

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
    if (file.size > FFMPEG_THRESHOLD_BYTES) {
      showStatus(
        `Grote video geladen (${formatFileSize(file.size)}). Bij starten leest FFmpeg.wasm WORKERFS het geluidspoor direct in blokken uit — 100% lokaal in je browser.`
      );
    } else {
      showStatus("Video geladen in je browser. Druk op 'Start AI-transcriptie' — er wordt niets geüpload.");
    }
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
      const useFfmpeg = file.size > FFMPEG_THRESHOLD_BYTES;
      showStatus(
        useFfmpeg
          ? `Stap 1/2: Grote video (${formatFileSize(file.size)}) — FFmpeg.wasm WORKERFS haalt compact 16 kHz spraakspoor uit het bestand…`
          : "Stap 1/2: Audio wordt in je browser uit de video gehaald (16 kHz)…"
      );
      setProgress(10, useFfmpeg ? "FFmpeg.wasm voorbereiden…" : "Audio-spoor decoderen in browser…");
      const { samples, duration } = await extractAudio16kHz(file);

      showStatus("Stap 2/2: Lokale Whisper AI verwerkt de spraak (100% privé op jouw apparaat)…");
      const whisperResult = await runWhisperInWorker(samples, lang, duration);
      setProgress(100, "Klaar!");

      renderTranscript({
        mode: `whisper-${whisperResult.device}`,
        model: whisperResult.model,
        language: lang,
        note: `Getranscribeerd met lokale Whisper AI (${whisperResult.device.toUpperCase()}) in je browser — klik op 'Exporteer Video…' om je video met ondertitels op te slaan.`,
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
    if (exportObjectUrl) {
      URL.revokeObjectURL(exportObjectUrl);
      exportObjectUrl = null;
    }
    videoPlayer.removeAttribute("src");
    videoPlayer.load();
    videoPlayer.classList.remove("has-video");
    playerEmpty.hidden = false;
    stageLed.classList.remove("is-ready", "is-active");
    stageDuration.textContent = "00:00";
    fileSummary.textContent = "Kies of sleep een video (.mp4, .webm, .mov, .m4v, .mkv · tot 1 GB)";
    kpiFile.textContent = "GEEN TAPE";
    kpiFileSub.textContent = "MP4, WebM, MOV, MKV (tot 1 GB)";
    kpiSegments.textContent = "0 REGELS";
    kpiWords.textContent = "0 woorden";
    kpiEdits.textContent = "ORIGINEEL";
    transcriptList.replaceChildren();
    segmentRows = [];
    transcriptEmpty.hidden = false;
    editorToolbar.hidden = true;
    transcriptNote.hidden = true;
    transcriptMeta.textContent = "Klik op een tijdcode-toets om te springen, of bewerk regels direct inline.";
    exportDownloadLink.hidden = true;
    setExportEnabled(false);
  });

  downloadSrtBtn.addEventListener("click", () => {
    if (currentResult) downloadFile(currentResult.srt, "srt", "text/plain;charset=utf-8");
  });

  downloadVttBtn.addEventListener("click", () => {
    if (currentResult) downloadFile(currentResult.vtt, "vtt", "text/vtt;charset=utf-8");
  });

  downloadAssBtn.addEventListener("click", () => {
    if (workingSegments.length) {
      const ass = buildAssFromSegments(
        workingSegments,
        exportStylePreset.value,
        Number(exportFontSize.value || 22),
        exportPosition.value
      );
      downloadFile(ass, "ass", "text/plain;charset=utf-8");
    }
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
