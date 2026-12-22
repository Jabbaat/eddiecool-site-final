# VideoScribe Studio (Statische Webversie) — Technisch Ontwerp

> Opgesteld door **Ideator (Fase B)** op basis van Eddie's keuze (**Optie 1**) en de 3 leerdoelen van **Coach**.

## 1. Doel & Scope
Een 100% statische, client-side webversie van **VideoScribe Studio** in `eddiecool-site-final/docs/videoscribe/` voor publicatie op `https://eddiecool.nl/videoscribe/` (gekoppeld vanaf `AI_Apps_vibe-coding.html`).

**In scope:**
- Lokale browser-AI met Whisper (`onnx-community/whisper-base_timestamped` via `@huggingface/transformers@3`, WebGPU met automatische WASM-fallback).
- Client-side *Snelle demo*-modus (4 voorbeeldregels zonder server of modeldownload).
- Tactiele Skeuomorfische Studio UI (**Zilver / Studio Dark / Auto**).
- Live `<track>` WebVTT-ondertiteling, inline transcript-editor, zoeken, bulk *Vervang woord overal* en *Herstel origineel*.
- Client-side exports: `.srt`, `.vtt`, `.ass`, `.txt`, `.json`, klembord-kopie en YouTube-hoofdstukken.
- Hybride browser-limiet tot **1 GB (`1024 MB`)**: video's `≤ 45 MB` direct via `OfflineAudioContext`, video's `> 45 MB` via `ffmpeg-audio-worker.js` (hergebruikt `../audio-studio/ffmpeg/ffmpeg-core.js` + `ffmpeg-core.wasm` met `WORKERFS`).

**Bewust buiten scope (blijft voorbehouden aan de lokale desktop-app in `VideoScribe-Studio`):**
- Python HTTP-backend, `/api/*`-endpoints, Gemini 4 Neon (`GEMINI_API_KEY`) en server-side FFmpeg video-exports voor bestanden >100 MB.

## 2. Bestandsstructuur

```text
eddiecool-site-final/docs/
├── AI_Apps_vibe-coding.html    # Bestaande overzichtspagina (+ 1 kaart met link ./videoscribe/)
└── videoscribe/
    ├── index.html              # Semantische HTML5-structuur met uitsluitend relatieve paden (./)
    ├── styles.css              # Skeuomorfische Studio UI (gekopieerd, responsief, light/dark)
    ├── app.js                  # 100% client-side state, 1 GB hybride audio-extractie, editor & exports
    ├── ffmpeg-audio-worker.js  # ES-module Web Worker voor grote video's (>45 MB) via WORKERFS
    ├── whisper-worker.js       # ES-module Web Worker voor Whisper AI met CDN/offline-foutafhandeling
    ├── README.md               # Lokaal testen & verschillen t.o.v. de lokale desktop-versie
    ├── design.md               # Dit technisch ontwerp
    └── uitleg.md               # Coach-uitleg & vervolgoefening
```

## 3. Architectuurkeuzes ("Waarom")
- **Uitsluitend relatieve paden (`./styles.css`, `./app.js`, `./whisper-worker.js`, `../AI_Apps_vibe-coding.html`):** Zorgt dat de app zonder aanpassing werkt op `https://eddiecool.nl/videoscribe/`, op een GitHub Pages projectpad én lokaal via `python -m http.server`.
- **Dynamische `import()` in `whisper-worker.js`:** Door `@huggingface/transformers@3` binnen `loadTranscriber()` te importeren in een `try/catch`, start de worker altijd netjes op en kan hij bij offline gebruik of een geblokkeerde CDN/adblocker een duidelijke Nederlandse foutmelding terugsturen in plaats van stil te crashen.
- **45 MB browserlimiet op `OfflineAudioContext`:** De browser decodeert het geluidsspoor van het videobestand in RAM naar 16 kHz mono PCM. Boven ~45 MB lopen browsertabbladen sneller tegen geheugenlimieten aan; een duidelijke melding voorkomt vastlopers en verwijst zo nodig naar de lokale desktop-versie.
- **Veilige DOM-opbouw (`textContent`, `.value`, `createElement`):** Geen enkel gebruik van `innerHTML`, zodat AI-output of bestandsnamen nooit script-injectie (XSS) kunnen veroorzaken.

## 4. Datastroom & Foutafhandeling
1. Bezoeker laadt of sleept een video → `validateFile()` controleert extensie (`.mp4`, `.webm`, `.mov`, `.m4v`, `.mkv`), `size > 0` en `size <= 45 MB`. Video wordt direct lokaal afgespeeld via `URL.createObjectURL(file)`.
2. **Bij Lokaal AI (Whisper):** `extractAudio16kHz()` decodeert het audiospoor naar 16 kHz mono; als het bestand geen audiospoor heeft of een onleesbare codec gebruikt, volgt een gerichte foutmelding. Daarna draait `whisper-worker.js` op een achtergrond-thread en meldt download- en verwerkingsvoortgang.
3. **Bij Snelle demo:** `generateDemoSegments()` bouwt direct 4 Nederlandstalige voorbeeldregels afgestemd op de videoduur zonder netwerkverkeer.
4. `renderTranscript()` rendert de bewerkbare regels veilig in de DOM, koppelt de WebVTT `<track>` aan `<video>` en activeert alle client-side exportknoppen.

## 5. Security & Testcriteria (voor Checker)
- **B1:** Alle benodigde statische bestanden en `design.md` zijn aanwezig en draaien via `http.server` zonder 404's.
- **B2:** Schone scheiding tussen HTML, CSS, client-side applicatielogica (`app.js`) en Web Worker (`whisper-worker.js`), met uitsluitend relatieve paden en werkende koppeling vanuit `AI_Apps_vibe-coding.html`.
- **B3:** Randgevallen afgehandeld: max. `45 MB`, lege/verkeerde bestanden, video zonder geluidsspoor, CDN/adblocker-fout bij Whisper-download en responsieve CSS (`@media`).
- **B4:** 0 calls naar `/api/health` of `/api/transcribe`, 0 referenties naar `GEMINI_API_KEY`, 0 `innerHTML` in `app.js`, en de lokale `VideoScribe-Studio`-repo blijft 100% intact (`6/6` unittests groen).
- **C1–C4:** `uitleg.md` is nuchter Nederlands, verwijst naar de echte bestanden, koppelt aan `team-memory.md` met een oefening en telt 100–500 woorden.
