# Kinetra Labs homepage

One-page static site for **Kinetra Labs (키네트라랩스)**: https://kinetralabs.ai
Plain HTML/CSS/JS, no build step needed to serve. Served by GitHub Pages from the `main` branch root.
Everything is self-hosted: no CDN, no external scripts, no trackers.

## Files

| File | Purpose |
|---|---|
| `index.html` | All page content |
| `style.css` | All styling (monochrome palette and type are CSS variables at the top) |
| `js/main.js` | Name toggles and the scroll-driven real2sim pipeline canvas (plain JS). The pipeline does nothing while the page loads: its draped cloth is settled in idle time and the canvas starts once the band is within a screen of the viewport |
| `js/g1.js` | The pipeline's humanoid (WebGL2, composited onto the 2D canvas); phones (under 600 px) fetch only the light model `assets/g1/g1lo.*` |
| `js/plasma.js` | The shared heat colour scale (plasma) for every heatmap |
| `js/heat.js` | Chart A: the six coupled-solver scenes in WebGL2 (reveal, per-scene motion, peak marker), and the uncertainty figure (cloth over a bottle); 2D SVG fallback. Each scene is built when its card comes within three quarters of a screen |
| `js/hero.js` | **Built file** for the 3D hero (three.js bundled and minified). Do not edit by hand |
| `src/hero3d.js` | Source of the 3D hero: a point cloud settles into a twin of a cloth lying on a bottle, then a hand (tracked points, dotted motion path) pinches the cloth and lifts it off under live physics (mass-spring, Verlet), strain in colour. Then the hand turns into a robot arm with a five-finger hand that does the task on its own path, then a 6-axis arm with a gripper and a humanoid do it on theirs, and the run loops back to the twin. No pointer interaction |
| `src/robot3d.js`, `src/robot-kin.js` | The hero's ending: the arms' drawing (7-axis Franka-like and 6-axis UR-like arms on a pedestal, five-finger hand or parallel gripper) and the kinematics, finger retargeting from the tracked hand points and IK. The arms' joint paths are solved in idle time a few ms at a time (`solveArmPathSteps`), so they do not hold up the page. Bundled into `js/hero.js` |
| `src/robot-paths.js` | The ending's cloth-lift paths, one per robot, on the hand's timing: the 7-axis arm a curved sweep and slow peel with its elbow swung in the null space; the 6-axis arm with the gripper straight down, up, an arc about its base and straight down; the humanoid a reach that arcs over onto the cloth and draws it up and back toward its body before laying it aside. Bundled into `js/hero.js` |
| `src/g1-robot.js`, `src/g1-kin.js` | The ending's last robot, a standing humanoid with three-finger hands, at a work table that comes up under the bottle and cloth for it (`src/hero3d.js` raises their drawing only; the cloth is simulated as for the other robots): drawing (matte greys, no marks), and kinematics driven from the model's joint tree (right-arm IK kept to human comfort ranges, the waist turning and a slight lean, legs keeping the feet planted, smoothed joint paths, thumb-index pinch). Its meshes are fetched only when the ending starts. Bundled into `js/hero.js` |
| `assets/robots/unitree_g1/` | The humanoid's model, packed for the web (`g1.json` joint tree + `g1.bin` simplified, quantized meshes, about 230 KB) by `tools/g1/build-g1.mjs`, with its licence (`LICENSE`) |
| `tools/g1/build-g1.mjs` | Rebuilds `assets/robots/unitree_g1/` from the source model (needs `fast-xml-parser` and `meshoptimizer`; see the file's header) |
| `fonts/` | Instrument Sans (SIL OFL, license included) |
| `vendor/three-LICENSE.txt` | three.js MIT license (three.js is bundled into `js/hero.js`) |
| `assets/robots/unitree_g1/LICENSE` | Humanoid model: Unitree G1 with Dex3 hands (`g1_with_hands.xml`) from MuJoCo Menagerie (github.com/google-deepmind/mujoco_menagerie, `unitree_g1/`, commit c78175e), © Unitree Robotics, BSD-3-Clause-style licence kept in `assets/robots/unitree_g1/LICENSE`. Meshes simplified and repacked; the logo part is left out. The page does not show the maker's name or logo |
| `404.html` | Page GitHub Pages shows for any missing path (header, a line, a link home; absolute URLs) |
| `robots.txt`, `sitemap.xml` | Crawl rules (allow all) and the one-page sitemap |
| `CNAME` | Custom domain for GitHub Pages (`kinetralabs.ai`). Do not delete |
| `.nojekyll` | Tells Pages to serve files as-is |

## Brand notes

- Type: eight size steps as CSS variables at the top of `style.css` (`--fs-h1` ... `--fs-label`, from the brand guide), weights 400 / 500 / 600, nothing under 12 px (SVG labels are sized in screen px through `--svgk`).
- Monochrome only: paper `#eeeeec`, white, black, greys. No gradients, glow, logo symbols, orbit or infinity shapes.
- Wordmark: the official vector from the brand identity work (`kinetralabs-wordmark-small-currentcolor.svg`), inlined once as `<symbol id="kl-wordmark">` in `index.html` and reused in the header and footer with `<use>`. It draws in `currentColor`; "labs" is the same colour at 56% opacity. To update it, replace the paths inside that symbol. No font is used for the wordmark.
- Copy rule: nothing about customers, results, funding, partners, founders or numbers until it is real.
- Colour exception: heatmaps (strain/stress/flow/uncertainty fields) and their colour scales use one scale, matplotlib *plasma*: `js/plasma.js` (`KLHeat`, used by `js/main.js`, `js/heat.js` and `src/hero3d.js`), the CSS variable `--heat` and the SVG gradients in `index.html`. Change them together. Everything else stays monochrome.
- `#numbers` charts: chart A carries a literature-based *theoretical estimate* (labelled, with citation). Charts B and C are schematic with no values until the team publishes measured figures.

## Rebuild the 3D hero

```sh
npm pack three@0.187.0 && tar -xzf three-0.187.0.tgz   # gives ./package
npx esbuild@0.28.2 src/hero3d.js --bundle --minify --format=esm --target=es2020 \
  --alias:three=./package/build/three.module.js --legal-comments=eof --outfile=js/hero.js
```

Behaviour: once the hero is in view it plays on its own (about 4 s: points settle into the twin, then about 7 s: the hand lifts the cloth off the bottle, then about 10 s: the hand's points turn into a robot, the cloth goes back on the bottle and the robot lifts it off along its own path, then two more robots in turn (a 6-axis arm with a parallel gripper, then the humanoid at its table), about 5.5 and 6.5 s: the last robot dissolves into points that build the next one, the cloth goes back, and the run plays 1.7 times faster with its physics; then about 3 s: the humanoid and its table dissolve into points, the cloth settles back onto the bottle, and it loops from the twin with the hand again, about 32 s per loop); the "Replay" button runs it from the start. No WebGL → a static line drawing of the cloth stays. `prefers-reduced-motion` → no playback; one still frame of the robot lifting the cloth is drawn; the pipeline shows still images per stage.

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
