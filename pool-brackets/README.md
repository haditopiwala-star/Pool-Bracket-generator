# Pool Tournament Bracket Builder

A simple React + Vite + Tailwind website to create and run pool tournaments:
- Solo or Duo (teams)
- Single Elimination, Double Elimination (4/8/16), Round Robin, Swiss
- Auto-advances BYEs
- Saves tournaments in your browser (localStorage)
- Import/Export tournament JSON

## Run locally
1) Install Node.js (LTS)
2) In this folder:

```bash
npm install
npm run dev
```

Open the URL shown in the terminal.

## Deploy online (Vercel)
### Fastest
1) Create a GitHub repo and push this folder
2) Go to Vercel → Add New → Project → Import your repo
3) Framework: Vite
4) Build command: `npm run build`
5) Output directory: `dist`
6) Deploy

## Deploy online (Netlify)
- Build command: `npm run build`
- Publish directory: `dist`
