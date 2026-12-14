# Kinetra Labs homepage

One-page static site for **Kinetra Labs (키네트라랩스)** — https://kinetralabs.ai
Plain HTML/CSS, no build step. Served by GitHub Pages from the `main` branch root.

## Files

| File | Purpose |
|---|---|
| `index.html` | All page content |
| `style.css` | All styling (colors are CSS variables at the top) |
| `CNAME` | Custom domain for GitHub Pages (`kinetralabs.ai`) — do not delete |
| `.nojekyll` | Tells Pages to serve files as-is |

## Where to edit copy (all in `index.html`)

All copy is intentionally short placeholder text. Nothing about customers, results or numbers is claimed — keep it that way until it's real.

| Section | Look for | What to change |
|---|---|---|
| Page title / SEO | `<title>`, `meta name="description"`, `og:*` in `<head>` | Title and one-line description |
| Hero | `<!-- HERO -->` | `.tagline` (English one-liner), `.tagline-ko` (Korean line) |
| What we do | `<!-- WHAT WE DO -->` | `.lead` sentence and the three `.card` titles/descriptions |
| Team | `<!-- TEAM -->` | Each `.person`: initials in `.avatar`, name in `<h3>`, role in `<p>`. Copy/delete blocks to change count. To use a photo, replace the `.avatar` div with `<img class="avatar" src="..." alt="Name">`. |
| Contact | `<!-- CONTACT -->` | Email address (both `href="mailto:..."` and the visible text) |
| Footer | `<footer>` | Copyright line |

Brand colors: edit `--accent`, `--bg`, etc. at the top of `style.css`.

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
