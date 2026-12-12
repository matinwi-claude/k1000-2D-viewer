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

To try the Worker on your computer: `npm run preview:worker`.

## Embedding: who may show the atlas on their website

Only the websites listed in `ALLOWED_SITES` in `wrangler.jsonc` can show the atlas in an iframe. Today that is khaero.com (and www.khaero.com). The browser enforces this, so the atlas won't appear on any other website, even with the same code. (Wix "Embed HTML" blocks work too: their inner frame on filesusr.com is allowed, but the page around it must still be on the list.)

**To add a website:** in `wrangler.jsonc`, add it inside the quotes after `ALLOWED_SITES`, separated by a space, e.g. `"khaero.com example.com"`, and commit to `main`. It works a minute or two later, after the automatic deploy. **To remove one**, delete it from the list the same way.

The embed code is the same for every allowed website. The "Copy embed code" button on the atlas (top left, hidden when embedded) copies it:

```html
<iframe
  src="https://YOUR-HOST/?embed=1"
  title="K1000ULE Parts Atlas"
  style="width:100%; aspect-ratio:16/10; min-height:min(560px,130vw); border:0; border-radius:12px;"
  loading="lazy">
</iframe>
```

Options, added to the address with `&`: `theme=light`, `accent=2f55b0` (highlight colour), `component=eo-ir` (open with a part selected), `labels=0` (hide labels).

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
