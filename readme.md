# Autofoglaló PWA + AI chat + Netlify automata setup

Ez a csomag GitHub-ra feltölthető, Netlify-ra köthető, gyökérszintű projekt.
A user oldalon egy egyszerű, üres chat ablak van. A chat a betöltött oktatási anyagból keres releváns részeket, majd OpenAI-val természetes magyar választ ad.

## Mi automatizált a csomagban?
- gyökérszintű, GitHub-kompatibilis fájlstruktúra
- Netlify build és functions útvonal előre beállítva (`netlify.toml`)
- Node verzió előre beállítva (`NODE_VERSION=20`)
- alapértelmezett OpenAI modell előre beállítva (`OPENAI_MODEL=gpt-4o-mini`)
- egyszerű `/api/chat` és `/api/health` végpontok redirecttel
- helyi futtatás `npm install` + `npm run dev`
- AI health check function a gyors hibakereséshez
- külön magyar nyelvű telepítési útmutató

## Amit még neked kell egyszer megcsinálni
1. GitHub repó létrehozása.
2. A projekt feltöltése a `main` branchre.
3. Netlify összekötése a GitHub repóval.
4. `OPENAI_API_KEY` beállítása Netlify-ban.

## Gyors build settings
- Production branch: `main`
- Base directory: üresen hagyható
- Build command: üresen hagyható
- Publish directory: `.`
- Functions directory: `netlify/functions`

## Kötelező environment variable
- `OPENAI_API_KEY=...`

## Opcionális environment variable
- `OPENAI_MODEL=gpt-4o-mini`

## Helyi futtatás
```bash
npm install
npm run dev
```

## Gyors ellenőrzés deploy után
- `https://SAJAT-DOMAIN/api/health`
- ha `ready: true`, az AI chat él

## Fő fájlok
- `index.html`
- `app.js`
- `netlify.toml`
- `netlify/functions/ai-chat.mjs`
- `netlify/functions/health.mjs`
- `netlify/functions/kifli-knowledge.mjs`
- `DEPLOY_AUTOMATA_HU.md`
- `NETLIFY_BUILD_SETTINGS.txt`
- `DEPLOY_TO_NETLIFY_TEMPLATE_URL.txt`


## Fontos

- Ezt a projektet **Netlify Import from Git** módban telepítsd.
- **Ne** sima drag-and-drop deployjal és **ne** GitHub Pages-re, mert akkor a `netlify/functions` backend nem fog elindulni.
- A flotta backend útvonala: `/api/fleet`
- Az AI chat útvonala: `/api/chat`


## Új: statikus / GitHub Pages fallback
- Ha a Netlify Functions backend nem érhető el, az app automatikusan helyi böngészős mentésre vált.
- Így GitHub Pagesen vagy sima statikus tárhelyen is belép és használható marad, de az adatok csak az adott böngészőben / eszközön maradnak meg.
- Teljes központi szinkronhoz továbbra is a Netlify Import from Git + Functions mód az ajánlott.
