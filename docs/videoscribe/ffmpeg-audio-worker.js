const FFMPEG_BASE = new URL("../audio-studio/ffmpeg/", self.location.href);
const CORE_JS_URL = new URL("ffmpeg-core.js", FFMPEG_BASE).href;
const CORE_WASM_URL = new URL("ffmpeg-core.wasm", FFMPEG_BASE).href;

const FORMAT_SPECS = {
  mp4: { ext: ".mp4", mime: "video/mp4", softCodec: "mov_text", subExt: ".srt" },
  webm: { ext: ".webm", mime: "video/webm", softCodec: "webvtt", subExt: ".vtt" },
  mkv: { ext: ".mkv", mime: "video/x-matroska", softCodec: "srt", subExt: ".srt" },
  mov: { ext: ".mov", mime: "video/quicktime", softCodec: "mov_text", subExt: ".srt" },
};

let ffmpegPromise = null;

async function fetchWasmWithProgress(url, onProgress) {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Kon FFmpeg-engine niet laden (HTTP ${resp.status}).`);
  }
  const total = Number(resp.headers.get("Content-Length") || "0");
  if (!resp.body || total <= 0) {
    return new Uint8Array(await resp.arrayBuffer());
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    if (onProgress) {
      onProgress(Math.min(99, Math.round((loaded / total) * 100)));
    }
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function loadFfmpeg(requestId) {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      self.postMessage({
        requestId,
        status: "loading",
        progress: 4,
        message: "FFmpeg.wasm laden (eerste keer ~32 MB, daarna uit browser-cache)…",
      });

      const [{ default: createFFmpegCore }, wasmBinary] = await Promise.all([
        import(CORE_JS_URL),
        fetchWasmWithProgress(CORE_WASM_URL, (pct) => {
          self.postMessage({
            requestId,
            status: "loading",
            progress: Math.max(5, Math.round(pct * 0.45)),
            message: `FFmpeg.wasm downloaden: ${pct}%`,
          });
        }),
      ]);

      self.postMessage({
        requestId,
        status: "loading",
        progress: 48,
        message: "FFmpeg-engine initialiseren…",
      });

      return await createFFmpegCore({ wasmBinary });
    })().catch((err) => {
      ffmpegPromise = null;
      throw err;
    });
  }
  return ffmpegPromise;
}

function safeUnlink(ffmpeg, path) {
  try {
    ffmpeg.FS.unlink(path);
  } catch {}
}

function mountInputBlob(ffmpeg, blob, fallbackName) {
  const mountDir = "/input";
  const extMatch = String(blob.name || fallbackName || "video.mp4").match(/\.[a-z0-9]{2,5}$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : ".mp4";
  const safeName = `source${ext}`;
  try {
    ffmpeg.FS.mkdir(mountDir);
  } catch {}
  try {
    ffmpeg.FS.unmount(mountDir);
  } catch {}
  ffmpeg.FS.mount(
    ffmpeg.FS.filesystems.WORKERFS,
    { blobs: [{ name: safeName, data: blob }] },
    mountDir
  );
  return { mountDir, inputPath: `${mountDir}/${safeName}`, ext };
}

async function handleExtractAudio(requestId, file) {
  const outPath = "/audio16k.pcm";
  let ffmpeg = null;
  let mountDir = null;
  try {
    ffmpeg = await loadFfmpeg(requestId);
    const mounted = mountInputBlob(ffmpeg, file, file.name);
    mountDir = mounted.mountDir;
    safeUnlink(ffmpeg, outPath);

    const logs = [];
    ffmpeg.setLogger(({ message }) => {
      if (message) logs.push(message);
    });
    ffmpeg.setProgress(({ progress }) => {
      if (typeof progress === "number" && Number.isFinite(progress)) {
        const clamped = Math.max(0, Math.min(1, progress));
        const pct = Math.min(96, Math.max(50, Math.round(50 + clamped * 45)));
        self.postMessage({
          requestId,
          status: "extracting",
          progress: pct,
          message: `Geluidspoor uit grote video halen (16 kHz): ${Math.round(clamped * 100)}%`,
        });
      }
    });

    self.postMessage({
      requestId,
      status: "extracting",
      progress: 50,
      message: "Geluidspoor uit grote video halen via WORKERFS…",
    });

    ffmpeg.reset();
    const exitCode = ffmpeg.exec(
      "-i",
      mounted.inputPath,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-f",
      "s16le",
      "-c:a",
      "pcm_s16le",
      outPath
    );

    if (exitCode !== 0) {
      const tail = logs.slice(-4).join(" ").trim();
      if (/does not contain any stream|output file does not contain|no audio/i.test(tail)) {
        throw new Error("Deze video bevat geen audiospoor om te transcriberen.");
      }
      throw new Error(`FFmpeg kon het audiospoor niet uitlezen (code ${exitCode}${tail ? `: ${tail}` : ""}).`);
    }

    const pcmBytes = ffmpeg.FS.readFile(outPath);
    if (!pcmBytes || pcmBytes.byteLength < 32) {
      throw new Error("Audio-extractie leverde geen bruikbare geluidsdata op.");
    }

    const sampleCount = Math.floor(pcmBytes.byteLength / 2);
    const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, sampleCount * 2);
    const samples = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      samples[i] = view.getInt16(i * 2, true) / 32768;
    }

    const duration = sampleCount / 16000;
    self.postMessage({ requestId, status: "complete", samples, duration }, [samples.buffer]);
  } finally {
    if (ffmpeg) {
      safeUnlink(ffmpeg, outPath);
      if (mountDir) {
        try {
          ffmpeg.FS.unmount(mountDir);
        } catch {}
      }
    }
  }
}

async function handleMuxSoftSubtitles(requestId, { file, format, subtitleContent, language }) {
  const fmtKey = String(format || "mp4").toLowerCase();
  const spec = FORMAT_SPECS[fmtKey];
  if (!spec) {
    throw new Error(`Niet-ondersteund videoformaat: ${format}`);
  }
  const subPath = `/subs${spec.subExt}`;
  const outPath = `/export${spec.ext}`;
  const langIso = language === "en" ? "eng" : "nld";

  let ffmpeg = null;
  let mountDir = null;
  try {
    ffmpeg = await loadFfmpeg(requestId);
    const mounted = mountInputBlob(ffmpeg, file, file.name);
    mountDir = mounted.mountDir;
    safeUnlink(ffmpeg, subPath);
    safeUnlink(ffmpeg, outPath);

    ffmpeg.FS.writeFile(subPath, new TextEncoder().encode(subtitleContent));

    let logs = [];
    ffmpeg.setLogger(({ message }) => {
      if (message) logs.push(message);
    });
    ffmpeg.setProgress(({ progress }) => {
      if (typeof progress === "number" && Number.isFinite(progress)) {
        const clamped = Math.max(0, Math.min(1, progress));
        const pct = Math.min(97, Math.max(52, Math.round(52 + clamped * 44)));
        self.postMessage({
          requestId,
          status: "exporting",
          progress: pct,
          message: `${fmtKey.toUpperCase()} met ondertitelspoor samenstellen: ${Math.round(clamped * 100)}%`,
        });
      }
    });

    const extraMp4 = fmtKey === "mp4" || fmtKey === "mov" ? ["-movflags", "+faststart"] : [];
    const canTryCopy = fmtKey !== "webm" || mounted.ext === ".webm";
    let rc = 1;

    if (canTryCopy) {
      self.postMessage({
        requestId,
        status: "exporting",
        progress: 55,
        message: `${fmtKey.toUpperCase()} ondertitelspoor verliesvrij koppelen…`,
      });
      ffmpeg.reset();
      rc = ffmpeg.exec(
        "-i",
        mounted.inputPath,
        "-i",
        subPath,
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-map",
        "1:0",
        "-c:v",
        "copy",
        "-c:a",
        "copy",
        "-c:s",
        spec.softCodec,
        "-metadata:s:s:0",
        `language=${langIso}`,
        "-disposition:s:0",
        "default",
        ...extraMp4,
        outPath
      );
    }

    if (rc !== 0) {
      logs = [];
      safeUnlink(ffmpeg, outPath);
      self.postMessage({
        requestId,
        status: "exporting",
        progress: 58,
        message: `Bronvideo omzetten naar ${fmtKey.toUpperCase()} + ondertitelspoor…`,
      });
      const avFlags =
        fmtKey === "webm"
          ? ["-c:v", "libvpx", "-crf", "32", "-b:v", "0", "-deadline", "realtime", "-cpu-used", "5", "-c:a", "libopus", "-b:a", "128k"]
          : ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k"];

      ffmpeg.reset();
      rc = ffmpeg.exec(
        "-i",
        mounted.inputPath,
        "-i",
        subPath,
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-map",
        "1:0",
        ...avFlags,
        "-c:s",
        spec.softCodec,
        "-metadata:s:s:0",
        `language=${langIso}`,
        "-disposition:s:0",
        "default",
        ...extraMp4,
        outPath
      );
    }

    if (rc !== 0) {
      const tail = logs.slice(-4).join(" ").trim();
      throw new Error(`Video-export (${fmtKey.toUpperCase()}) mislukt${tail ? `: ${tail}` : "."}`);
    }

    const bytes = ffmpeg.FS.readFile(outPath);
    if (!bytes || bytes.byteLength === 0) {
      throw new Error("Exportbestand is leeg. Probeer een kleiner bestand of download losse .srt/.vtt ondertitels.");
    }
    const copy = new Uint8Array(bytes);
    self.postMessage(
      {
        requestId,
        status: "complete",
        buffer: copy.buffer,
        mime: spec.mime,
        ext: spec.ext,
      },
      [copy.buffer]
    );
  } finally {
    if (ffmpeg) {
      safeUnlink(ffmpeg, subPath);
      safeUnlink(ffmpeg, outPath);
      if (mountDir) {
        try {
          ffmpeg.FS.unmount(mountDir);
        } catch {}
      }
    }
  }
}

async function handleConvertVideo(requestId, { blob, format }) {
  const fmtKey = String(format || "mp4").toLowerCase();
  const spec = FORMAT_SPECS[fmtKey];
  if (!spec) {
    throw new Error(`Niet-ondersteund doelformaat: ${format}`);
  }
  const outPath = `/converted${spec.ext}`;
  let ffmpeg = null;
  let mountDir = null;
  try {
    ffmpeg = await loadFfmpeg(requestId);
    const mounted = mountInputBlob(ffmpeg, blob, blob.type && blob.type.includes("mp4") ? "rec.mp4" : "rec.webm");
    mountDir = mounted.mountDir;
    safeUnlink(ffmpeg, outPath);

    let logs = [];
    ffmpeg.setLogger(({ message }) => {
      if (message) logs.push(message);
    });
    ffmpeg.setProgress(({ progress }) => {
      if (typeof progress === "number" && Number.isFinite(progress)) {
        const clamped = Math.max(0, Math.min(1, progress));
        const pct = Math.min(98, Math.max(55, Math.round(55 + clamped * 42)));
        self.postMessage({
          requestId,
          status: "exporting",
          progress: pct,
          message: `Ingebrande video omzetten naar ${fmtKey.toUpperCase()}: ${Math.round(clamped * 100)}%`,
        });
      }
    });

    const extraMp4 = fmtKey === "mp4" || fmtKey === "mov" ? ["-movflags", "+faststart"] : [];
    const avFlags =
      fmtKey === "webm"
        ? ["-c:v", "libvpx", "-crf", "30", "-b:v", "0", "-deadline", "realtime", "-cpu-used", "5", "-c:a", "libopus", "-b:a", "128k"]
        : ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k"];

    self.postMessage({
      requestId,
      status: "exporting",
      progress: 58,
      message: `Ingebrande video verpakken als ${fmtKey.toUpperCase()}…`,
    });

    ffmpeg.reset();
    const rc = ffmpeg.exec("-i", mounted.inputPath, ...avFlags, ...extraMp4, outPath);
    if (rc !== 0) {
      const tail = logs.slice(-4).join(" ").trim();
      throw new Error(`Conversie naar ${fmtKey.toUpperCase()} mislukt${tail ? `: ${tail}` : "."}`);
    }

    const bytes = ffmpeg.FS.readFile(outPath);
    const copy = new Uint8Array(bytes);
    self.postMessage(
      {
        requestId,
        status: "complete",
        buffer: copy.buffer,
        mime: spec.mime,
        ext: spec.ext,
      },
      [copy.buffer]
    );
  } finally {
    if (ffmpeg) {
      safeUnlink(ffmpeg, outPath);
      if (mountDir) {
        try {
          ffmpeg.FS.unmount(mountDir);
        } catch {}
      }
    }
  }
}

self.addEventListener("message", async (event) => {
  const data = event.data || {};
  const requestId = data.requestId || 0;
  const action = data.action || "extract-audio";

  try {
    if (action === "extract-audio") {
      if (!data.file) throw new Error("Geen videobestand ontvangen in FFmpeg-worker.");
      await handleExtractAudio(requestId, data.file);
    } else if (action === "mux-soft") {
      await handleMuxSoftSubtitles(requestId, data);
    } else if (action === "convert-video") {
      await handleConvertVideo(requestId, data);
    } else {
      throw new Error(`Onbekende FFmpeg-worker actie: ${action}`);
    }
  } catch (err) {
    self.postMessage({
      requestId,
      status: "error",
      error: err?.message || String(err),
    });
  }
});
