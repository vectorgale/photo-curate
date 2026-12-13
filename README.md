# PhotoCurate — Smart Photo Deduplicator & Album Curator

A general-purpose, **100% client-side** web app that scans any folder of photos, groups burst shots and near-duplicates, automatically picks the sharpest full-resolution frame per moment, and lets you choose any exact number of photos you want to keep.

Photos **never leave the user's browser** — zero servers, zero uploads, zero hosting costs.

## Features
- **Drag-and-drop or Folder Picker** — supports JPG, PNG, and WebP (videos and non-images are safely skipped).
- **Multi-threaded Web Worker Analysis** — parses EXIF capture timestamps and orientation, computes 64-bit DCT perceptual hashes, 12×12 spatial color vectors, 64-bin color histograms, and smoothed Laplacian sharpness scores.
- **Anti-Chaining Similar-Photo Grouping** — groups burst sequences, orientation/framing flips, and compressed messaging copies (e.g., WhatsApp) without accidentally chaining unrelated scenes. Supports **Strict / Balanced / Aggressive** presets.
- **User-Chosen Photo Count** — keep all unique moments, or enter any target number (before or after scanning, with dynamic `25% / 50% / 75% / All` presets) using visual + temporal redundancy pruning that protects sparse months and keeps maximum variety.
- **Visual Review & Manual Overrides** — inspect every burst group side by side, click any sibling photo to override the `[BEST]` pick, restore or swap trimmed pairs, filter by month via the interactive timeline chart, and zoom in with the full-resolution lightbox.
- **Lossless Export** — copy untouched original files directly into a new local folder (Chrome/Edge File System Access API), download a zero-recompression ZIP archive, or export a CSV grouping report.

## How to Share This App

Because PhotoCurate has **zero build steps and zero backend dependencies**, you can share it in seconds:

1. **Netlify Drop (15 seconds, free HTTPS URL)**
   - Visit [app.netlify.com/drop](https://app.netlify.com/drop) and drag the `photo-curate` folder onto the page to get a shareable link immediately.
2. **GitHub Pages / Cloudflare Pages / Vercel**
   - Upload or push the `photo-curate` folder to a repository and deploy it as a static site (no build command required; root directory is `.`).
3. **Offline Folder Share**
   - Zip and share the `photo-curate` folder directly — anyone can unzip it and double-click `index.html` to run it locally in their browser.

## Privacy, Safety & Legal Notes

- **Privacy & Data Protection:** PhotoCurate runs 100% locally in your browser with no backend, cookies, analytics, telemetry, or tracking. No photos, filenames, or metadata are ever uploaded, stored externally, or shared.
- **Non-Destructive & User Responsibility:** Your original source photos are only read — never modified or deleted. Always verify your exported folder or ZIP archive before deleting any original files.
- **Original Code & Zero Dependencies:** Written from scratch using standard browser Web APIs with no bundled third-party libraries, external CDNs, or copyrighted media/font assets.
- **License & No-Warranty Disclaimer:** Released under the [MIT License](LICENSE). This software is provided **"AS IS"**, without warranty of any kind, express or implied, and the authors/copyright holders are not liable for any claim, damages, or data loss.
- **Third-Party Trademarks:** Any product, browser, or platform names mentioned solely for compatibility or hosting guidance (such as Chrome, Edge, Safari, Firefox, Opera, WhatsApp, GitHub, Netlify, Vercel, or Cloudflare) are trademarks of their respective owners. This project is independent and unaffiliated with any of them.

