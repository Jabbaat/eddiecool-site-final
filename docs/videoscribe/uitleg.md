# Uitleg: VideoScribe Studio (Statische Whisper Webversie)

> Geschreven door **Coach** voor Eddie — sluit aan op jouw leerlijn in `team-memory.md` (ca. 2,5 minuten leestijd).

## 1. Hoe de statische webversie werkt

In `docs/videoscribe/` staat een losse browser-editie die niets van jouw lokale Python-app in `VideoScribe-Studio` nodig heeft:

- **[index.html](./index.html) & [styles.css](./styles.css):** Laden uitsluitend via relatieve paden (`./styles.css`, `./app.js`) en bieden de Skeuomorfische UI met een teruglink naar `../AI_Apps_vibe-coding.html`. Alle server-knoppen (Gemini en FFmpeg video-export) zijn weggelaten zodat bezoekers geen dode knoppen zien.
- **[app.js](./app.js):** Beheert de volledige app in de browser zonder enige backend-call. `validateFile()` staat bestanden tot `1 GB` toe: video's tot `45 MB` gaan direct via `extractAudioInBrowser()` (`OfflineAudioContext`), en bestanden boven `45 MB` (of lastige codecs) schakelen automatisch over op `extractAudioWithFfmpegWorker()`. `generateDemoSegments()` maakt bij *Snelle demo* direct voorbeeldregels zonder download. Alle tekst wordt veilig via `textContent` en `.value` geplaatst (geen `innerHTML`).
- **[ffmpeg-audio-worker.js](./ffmpeg-audio-worker.js):** Hergebruikt jouw bestaande `../audio-studio/ffmpeg/ffmpeg-core.js` en `.wasm` met `WORKERFS`. Daardoor leest FFmpeg grote video's (`>100 MB`) in kleine blokken vanaf schijf zonder 500 MB in RAM te kopiëren, haalt het 16 kHz spraakspoor eruit én koppelt schakelbare ondertitelsporen (`MP4`, `MKV`, `MOV`, `WebM`) of converteert ingebrande Canvas-exports naar het gekozen videoformaat.
- **[whisper-worker.js](./whisper-worker.js):** Draait het AI-model (`onnx-community/whisper-base_timestamped`) op een aparte achtergrond-thread via `loadTranscriber()` (WebGPU met automatische WASM-fallback). Door `@huggingface/transformers@3` dynamisch met `import()` te laden binnen een `try/catch`, vangt `friendlyLoadError()` netjes af als een bezoeker offline is of een adblocker de ~75 MB download blokkeert.

## 2. Drie sleutelconcepten uit deze bouw

- **Relatieve paden (`./` en `../`):** Een pad dat begint met `./` kijkt altijd vanaf de huidige map, waardoor je app op zowel `eddiecool.nl/videoscribe/` als `localhost:8080/videoscribe/` zonder aanpassing werkt.
- **WORKERFS streaming (`FFmpeg.wasm`):** Mount een `File`-object als virtueel bestand in een Web Worker, zodat een grote video (bijv. 250 MB) in kleine stukjes gelezen wordt in plaats van één reusachtige `ArrayBuffer` in RAM.
- **Graceful feature-stripping:** Bij een statische uitgave haal je backend-afhankelijke opties volledig uit zowel de UI als de code, zodat er nul mislukte netwerkcalls in de console verschijnen.

## 3. Kleine zelf-doen oefening (10 minuten)

Open [app.js](./app.js) bij `validateFile()` en voeg een zachte waarschuwing (`showStatus`) toe zodra een video tussen de `25 MB` en `45 MB` groot is, zodat bezoekers vooraf weten dat audio-extractie enkele seconden kan duren.

## Voorstel voor `team-memory.md` (pas na jouw "ja")
- **Afgerond (`2026-12-22`, VideoScribe Web):** Statische GitHub Pages subpad-build met relatieve paden, dynamische CDN-foutafhandeling in een Web Worker, `45 MB` browserlimiet en zero-backend feature-stripping.
