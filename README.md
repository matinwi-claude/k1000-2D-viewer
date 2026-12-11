# K1000ULE 2D Parts Atlas

An interactive, exploded line drawing of the K1000ULE: click a part, payload or radio to see its specifications. The atlas runs entirely in the browser (no login, no WebGL). A small Cloudflare Worker serves it and controls which websites may embed it.

This is a standalone copy of the atlas from the K1000 Interactive site (`/parts` there).

## Run it on your computer

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev        # opens a local preview, usually http://localhost:5173
npm run build      # makes the finished website in dist/
```

## Put it online (Cloudflare)

Pushes to `main` deploy automatically to the `k1000-2d-viewer` Worker through Cloudflare Workers Builds (build command `npm run build`, deploy command `npx wrangler deploy`). Settings live in `wrangler.jsonc`.

The Worker (`worker/index.ts`) serves the built site from `dist/` and decides which websites may show the atlas in an iframe. `public/_redirects` makes `/parts` show the atlas too, so older links keep working.

To try the Worker on your computer: put `EMBED_SECRET="anything"` and `EMBED_PASSWORD="anything"` in a file called `.dev.vars`, then run `npm run preview:worker`.

## Embedding: who may show the atlas on their website

Other websites can show the atlas only if they are allowed. The browser enforces this, so copying someone's iframe code to another website does not work.

- **Always allowed** (no key needed): the websites in `ALWAYS_ALLOWED_SITES` in `wrangler.jsonc`. Today that is khaero.com (and www.khaero.com).
- **Verified partners**: they open **`/embed`** on the atlas's address, type the access password and their website, and get a ready-made iframe code. The code carries a signed key that works only on the website they typed (and its www. form).

### One-time setup in Cloudflare

Workers & Pages → `k1000-2d-viewer` → Settings → Variables and Secrets → Add, type **Secret**:

| Name | Value |
| --- | --- |
| `EMBED_PASSWORD` | The password you give verified partners. |
| `EMBED_SECRET` | A long random string that signs the keys, e.g. from `openssl rand -base64 32`. Nobody needs to know it. |

Until both are set, `/embed` says embedding is not switched on, and only the always-allowed sites can embed.

### Everyday changes

- **Let someone embed:** give them the `/embed` address and the password.
- **Stop one website:** add it to `BLOCKED_SITES` in `wrangler.jsonc` (separate with spaces, e.g. `"example.com other.org"`) and commit to `main`. Its codes stop working after the deploy, and `/embed` refuses to make new ones for it. Remove it from the list to allow it again.
- **Change the password:** change the `EMBED_PASSWORD` secret. Codes already handed out keep working.
- **Cancel every code ever handed out:** change the `EMBED_SECRET` secret. Partners then need to make a new code on `/embed`.
- **Add a site that never needs a code:** add it to `ALWAYS_ALLOWED_SITES` in `wrangler.jsonc`.

### Embed code options

The code from `/embed` looks like this:

```html
<iframe
  src="https://YOUR-HOST/?embed=1&key=…"
  title="K1000ULE Parts Atlas"
  style="width:100%; aspect-ratio:16/10; min-height:min(560px,130vw); border:0; border-radius:12px;"
  loading="lazy">
</iframe>
```

Options, added to the address with `&`: `theme=light`, `accent=2f55b0` (highlight colour), `component=eo-ir` (open with a part selected), `labels=0` (hide labels). Always-allowed sites can leave out `key`.

## Where things are

| File | What's in it |
| --- | --- |
| `src/data/components.ts` | Every part: names, groups, descriptions, specs (`SPECS`), battery packs, radio waveforms |
| `src/data/build.ts` | The payloads and radios shown in the side panel, in order |
| `src/parts/PartsApp.tsx` | The atlas itself: drawing, zoom, labels, side panel, specifications |
| `src/parts/parts.css` | Its styles, including the phone layout |
| `src/parts/labels.ts` | Position of the big group labels (Tail, Center Wing, …) |
| `src/parts/lineart.json`, `lineart-payloads.json` | The drawings themselves |

**The drawings are generated, not drawn by hand.** They are rendered from the 3D model and the CAD files in the main K1000 Interactive repository (`tools/lineart.ts`). To change a drawing or add a new part's drawing, regenerate it there and copy the two `lineart*.json` files here. Text, specs and styles can be changed here directly.
