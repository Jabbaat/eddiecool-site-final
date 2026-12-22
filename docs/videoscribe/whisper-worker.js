const TRANSFORMERS_CDN = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3";
const MODEL_ID = "onnx-community/whisper-base_timestamped";

let transcriberPromise = null;
let activeDevice = "wasm";

function friendlyLoadError(err) {
  const raw = err?.message || String(err || "");
  if (/failed to fetch|networkerror|load failed|imported module|cors|offline|abort/i.test(raw)) {
    return (
      "Kon het Whisper AI-model (~75 MB) niet downloaden. Controleer je internetverbinding " +
      "of zet je adblocker tijdelijk uit voor cdn.jsdelivr.net en huggingface.co, " +
      "of probeer eerst 'Snelle demo'."
    );
  }
  return `Laden van Whisper AI is mislukt (${raw}). Probeer de pagina te herladen of kies 'Snelle demo'.`;
}

async function loadTranscriber(progressCallback) {
  if (!transcriberPromise) {
    transcriberPromise = (async () => {
      let transformers;
      try {
        transformers = await import(TRANSFORMERS_CDN);
      } catch (importErr) {
        throw new Error(friendlyLoadError(importErr));
      }

      const { env, pipeline } = transformers;
      env.allowLocalModels = false;
      env.useBrowserCache = true;

      const hasWebGpu = typeof navigator !== "undefined" && "gpu" in navigator;
      if (hasWebGpu) {
        try {
          activeDevice = "webgpu";
          return await pipeline("automatic-speech-recognition", MODEL_ID, {
            device: "webgpu",
            dtype: {
              encoder_model: "fp32",
              decoder_model_merged: "q4",
            },
            progress_callback: progressCallback,
          });
        } catch {
          self.postMessage({
            status: "info",
            message: "WebGPU niet beschikbaar, schakelt automatisch over naar CPU (WASM)…",
          });
        }
      }

      activeDevice = "wasm";
      try {
        return await pipeline("automatic-speech-recognition", MODEL_ID, {
          device: "wasm",
          dtype: "q8",
          progress_callback: progressCallback,
        });
      } catch (wasmErr) {
        throw new Error(friendlyLoadError(wasmErr));
      }
    })().catch((err) => {
      transcriberPromise = null;
      throw err;
    });
  }
  return transcriberPromise;
}

const LANG_MAP = {
  nl: "dutch",
  en: "english",
  auto: null,
};

self.addEventListener("message", async (event) => {
  const { audio, language, duration } = event.data || {};

  try {
    self.postMessage({
      status: "loading",
      progress: 8,
      message: "Whisper AI-model laden (eerste keer ~75 MB, daarna direct uit browser-cache)…",
    });

    const transcriber = await loadTranscriber((info) => {
      if (info && info.status === "progress" && typeof info.progress === "number") {
        const pct = Math.min(92, Math.max(10, Math.round(info.progress)));
        const fileName = info.file ? ` (${info.file.split("/").pop()})` : "";
        self.postMessage({
          status: "progress",
          progress: pct,
          message: `Whisper AI-model downloaden${fileName}: ${pct}%`,
        });
      }
    });

    self.postMessage({
      status: "transcribing",
      progress: 60,
      message: `AI luistert naar je video via ${activeDevice.toUpperCase()}…`,
    });

    const whisperLang = LANG_MAP[language] ?? null;
    const options = {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
      task: "transcribe",
    };
    if (whisperLang) {
      options.language = whisperLang;
    }

    const output = await transcriber(audio, options);
    const rawChunks = Array.isArray(output?.chunks) ? output.chunks : [];
    const totalDuration = Number(duration) > 0 ? Number(duration) : 10;

    const segments = rawChunks
      .map((chunk, idx) => {
        const text = String(chunk?.text || "").trim();
        if (!text) return null;
        const ts = Array.isArray(chunk.timestamp) ? chunk.timestamp : [0, null];
        const start = Math.max(0, Number(ts[0] ?? 0));
        let end = ts[1] !== null && ts[1] !== undefined ? Number(ts[1]) : null;
        if (end === null || !Number.isFinite(end) || end <= start) {
          const nextChunk = rawChunks[idx + 1];
          const nextStart = Array.isArray(nextChunk?.timestamp) ? Number(nextChunk.timestamp[0]) : NaN;
          end = Number.isFinite(nextStart) && nextStart > start ? nextStart : Math.min(totalDuration, start + 3.5);
        }
        return {
          start: Number(start.toFixed(2)),
          end: Number(Math.max(start + 0.4, end).toFixed(2)),
          text,
        };
      })
      .filter(Boolean);

    if (segments.length === 0 && output?.text && output.text.trim()) {
      segments.push({
        start: 0,
        end: Number(totalDuration.toFixed(2)),
        text: output.text.trim(),
      });
    }

    if (segments.length === 0) {
      throw new Error("Geen verstaanbare spraak gevonden in deze video (alleen muziek of stilte?).");
    }

    self.postMessage({
      status: "complete",
      device: activeDevice,
      model: MODEL_ID,
      segments,
    });
  } catch (err) {
    self.postMessage({
      status: "error",
      error: err?.message || String(err),
    });
  }
});
