# Kinetra Labs homepage

One-page static site for **Kinetra Labs (키네트라랩스)**: https://kinetralabs.ai
Plain HTML/CSS/JS, no build step needed to serve. Served by GitHub Pages from the `main` branch root.
Everything is self-hosted: no CDN, no external scripts, no trackers.

## Files

| File | Purpose |
|---|---|
| `index.html` | All page content, plus the logo as inline SVG (`#kl-rib` path, `#kl-mark` symbol) |
| `style.css` | All styling (brand colors are CSS variables at the top) |
| `js/main.js` | Name toggles, logo construction drawing, scroll-driven real2sim pipeline canvas (plain JS) |
| `js/hero.js` | **Built file** for the 3D hero (three.js bundled and minified). Do not edit by hand |
| `src/hero3d.js` | Source of the 3D hero: ribbon + orbiting orb, pointer/touch/scroll interaction |
| `fonts/` | Comfortaa (wordmark) and Outfit (text), both SIL OFL, licenses included |
| `vendor/three-LICENSE.txt` | three.js MIT license (three.js is bundled into `js/hero.js`) |
| `CNAME` | Custom domain for GitHub Pages (`kinetralabs.ai`). Do not delete |
| `.nojekyll` | Tells Pages to serve files as-is |

## Brand notes

- Logo: traced from the line mark on the brand board, stored once as `<path id="kl-rib">` in `index.html` and reused (header, hero fallback, contact, construction drawing, favicon).
- The logo is interim. To swap in the official vector logo: replace the `d=""` of `#kl-rib` (64×40 viewBox) and the orb `<circle>` inside `<symbol id="kl-mark">`, then update the favicon data URI in `<head>`. The 3D ribbon in `src/hero3d.js` follows the same centre line (the `segs` array); adjust it only if the new shape differs a lot.
- Restraint: no glows, drop shadows or gradient washes behind sections. Colour comes only from the logo ribbon, the orb and small accents.
- Wordmark font: Comfortaa (700 for "kinetra", 300 for "labs"). The board is an image, so this is the closest open font we found, not a confirmed match.
- Copy rule: nothing about customers, results, funding, partners or numbers until it is real.

## Rebuild the 3D hero

```sh
npm pack three@0.187.0 && tar -xzf three-0.187.0.tgz   # gives ./package
npx esbuild@0.28.2 src/hero3d.js --bundle --minify --format=esm --target=es2020 \
  --alias:three=./package/build/three.module.js --legal-comments=eof --outfile=js/hero.js
```

Behaviour: no WebGL → the static SVG logo stays. `prefers-reduced-motion` → one still frame, and the pipeline shows still images per stage.

## Preview locally

```sh
python3 -m http.server 8000   # then open http://localhost:8000
```

## Deploy

Push to `main`. GitHub Pages rebuilds automatically (about a minute).

## DNS (Cloudflare) — set by the owner

All records **DNS only (grey cloud)**, not proxied.

| Type | Name | Value |
|---|---|---|
| A | `@` | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| AAAA (optional) | `@` | `2606:50c0:8000::153` |
| AAAA (optional) | `@` | `2606:50c0:8001::153` |
| AAAA (optional) | `@` | `2606:50c0:8002::153` |
| AAAA (optional) | `@` | `2606:50c0:8003::153` |
| CNAME | `www` | `kinetralabsofficial-maker.github.io` |

After DNS propagates and GitHub issues the certificate, turn on HTTPS:
Repo → Settings → Pages → check **Enforce HTTPS**, or

```sh
gh api -X PUT repos/kinetralabsofficial-maker/kinetralabsofficial-maker.github.io/pages \
  -f cname=kinetralabs.ai -F https_enforced=true
```
