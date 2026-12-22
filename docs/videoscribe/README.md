# VideoScribe Studio (Statische Whisper AI Webversie)

Deze map bevat de 100% statische, client-side webversie van **VideoScribe Studio** voor **`https://eddiecool.nl/videoscribe/`**. Alle verwerking gebeurt direct in de browser van de bezoeker — er worden geen videobestanden geüpload en er is geen backend of API-key nodig.

## Lokaal testen

Start een eenvoudige lokale webserver vanuit de `docs/`-map van `eddiecool-site-final`:

```powershell
cd C:\Users\Eddie\Documents\GitHub\eddiecool-site-final\docs
python -m http.server 8080
```

Open daarna **`http://127.0.0.1:8080/videoscribe/`** (en test de link vanaf `http://127.0.0.1:8080/AI_Apps_vibe-coding.html`).

> Gebruik altijd een lokale HTTP-server (niet direct dubbelklikken via `file://`), omdat browsers ES-module Web Workers (`./whisper-worker.js`) alleen over HTTP/HTTPS mogen laden.

## Verschillen t.o.v. de lokale desktop-versie (`VideoScribe-Studio`)

| Onderdeel | Statische webversie (`eddiecool.nl/videoscribe/`) | Lokale desktop-versie (`VideoScribe-Studio`) |
| --- | --- | --- |
| **AI-motor** | Lokale Whisper AI (`onnx-community/whisper-base_timestamped`, WebGPU/WASM) + client-side *Snelle demo* | Lokale Whisper AI + optioneel Gemini 4 Neon via `GEMINI_API_KEY` |
| **Max. bestandsgrootte** | **1 GB** op desktop (hybride: `≤ 45 MB` direct via Web Audio, `> 45 MB` via `../audio-studio/ffmpeg/` `WORKERFS` zonder volledige RAM-kopie) | **2 GB** (gestreamde server-upload + native FFmpeg audio-extractie) |
| **Exports** | **Video met ondertitels** (MP4, WebM, MKV, MOV — schakelbaar ondertitelspoor via `FFmpeg.wasm` én ingebrand via Canvas + MediaRecorder) + `.srt`, `.vtt`, `.ass`, `.txt`, `.json`, klembord & YouTube-hoofdstukken | Zelfde formaten via native server-FFmpeg (snellere burn-in bij lange video's) |
| **Backend nodig?** | Nee (GitHub Pages / elke statische host) | Ja (lokale Python `server.py`) |
