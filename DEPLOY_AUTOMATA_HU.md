# Teljes élesítési útmutató

## 1. GitHub
- Hozz létre egy új repót.
- A branch neve legyen `main`.
- A ZIP-et csomagold ki, és a fájlokat/mappákat közvetlenül a repó gyökerébe töltsd fel.
- Ne magát a ZIP-et töltsd fel.

## 2. Netlify
### Ajánlott módszer
- Netlify-ben válaszd az új projekt importálását GitHubból.
- Válaszd ki a repót.
- Ha kézzel kérdez build beállítást, ezt add meg:
  - Production branch: `main`
  - Base directory: üres
  - Build command: üres
  - Publish directory: `.`
  - Functions directory: `netlify/functions`

### Amit a csomag már megold helyetted
- `netlify.toml` alapján a publish és functions útvonal előre meg van adva.
- Az `OPENAI_MODEL` alapérték előre be van írva.
- A Node verzió előre be van állítva.
- A chat a `/api/chat` végpontot használja.

## 3. OpenAI kulcs
Ezt nem lehet biztonságosan beégetni a projektbe.
Ezt a Netlify projekt környezeti változói között kell beállítanod:

- `OPENAI_API_KEY=sk-...`

Opcionálisan megadhatod ezt is:
- `OPENAI_MODEL=gpt-4o-mini`

## 4. Deploy után ellenőrzés
Nyisd meg ezt:
- `/api/health`

Ha ezt látod, jó:
- `"ready": true`

## 5. Mi automatikus innentől?
Ha a GitHub repó össze van kötve Netlify-val, minden új push után automatikus új deploy indul.

## 6. Ha a chat nem válaszol
Ellenőrizd ezeket:
- az `OPENAI_API_KEY` tényleg be van állítva
- új deploy lefutott a kulcs megadása után
- az `/api/health` már `ready: true` választ ad
