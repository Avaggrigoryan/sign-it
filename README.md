# Sign It

Sign and fill in PDFs in the browser. Everything, including building the
final PDF, happens on your device: files are never uploaded anywhere.

**Use it now: https://avaggrigoryan.github.io/sign-it/** — on a computer or a
phone, with nothing to install and no account.

Free and open source under the [MIT license](LICENSE).

## Features

- **Signatures and initials** — draw with a mouse or finger, type your name in
  a handwriting font, or upload a PNG/JPEG (with optional removal of the white
  paper background). Both can be remembered on the device for next time, and
  initials can be put on every page in one click.
- **Images** — place a logo, company stamp or any PNG, JPEG or WebP picture.
- **Shapes and highlights** — rectangles, ellipses, lines and arrows in a
  choice of colour and thickness, and a translucent highlighter.
- **Text, dates and tick marks** — free text (sans or serif, bold, underline,
  size, colour), dates from a calendar picker in several formats (including
  Armenian), and ✓ / ✗ / ● marks you click onto checkboxes.
- **Whiteout** — cover mistakes or old values before writing over them.
  (This hides content visually; it is not secure redaction.)
- **Password-protected PDFs** — files that only restrict printing or editing
  open straight away; files that need a password to open ask for it. They are
  decrypted on the device, and the exported copy has no password.
- **PDF forms** — fillable fields in the PDF are detected and can be filled in
  place, optionally locked (flattened) on export.
- **Pages** — thumbnails, rotate, reorder, delete, and merge in more PDFs.
- **Editing comfort** — drag, resize, snapping guides, copy/paste/duplicate,
  copy to all / odd / even / chosen pages, undo, zoom and fit-to-width, and a
  layout that works on phones.
- **Autosave** — the current document and everything placed on it are saved in
  the browser (IndexedDB), so a reload doesn't lose work.
- **Scan simulation** — optionally make the export look physically scanned.

Text is written into the PDF as real, searchable text using the bundled DejaVu
fonts (Latin, Cyrillic, Greek, Armenian, …); the editor uses the same fonts so
the preview matches the output.

## Development

```bash
npm install   # also copies pdf.js assets into public/ (see scripts/)
npm run dev   # http://localhost:3000
```

Checks (also run by CI on every pull request):

```bash
npx tsc --noEmit
npm run lint
npm test
npm run build
```

### Hosting

There is no server part, so the app can run from any static host:

```bash
STATIC_EXPORT=1 npm run build   # writes the site to out/
```

To serve it from a sub-path, also set `NEXT_PUBLIC_BASE_PATH`, for example to
`/sign-it`.

**GitHub Pages** is set up in `.github/workflows/pages.yml`. In the repository
choose *Settings → Pages → Source: GitHub Actions*; every push to `main` is then
published. The workflow is skipped while the repository is private.

### Rust / WebAssembly

The CPU-heavy work runs in Rust compiled to WebAssembly, in `rust/`:

- `sign-pixels` — the scan look, white background removal and finding the
  ink in a signature, in fixed-point maths vectorised with WebAssembly SIMD
  (about 2–2.5× faster than the JavaScript loops it replaces; `npm test`
  prints the timings). `src/lib/pixels.ts` keeps the JavaScript versions as a
  fallback and as the reference the tests compare against.
- `sign-pdf` — decrypts password-protected PDFs with
  [lopdf](https://crates.io/crates/lopdf) so pdf-lib can export them. It is
  only downloaded when an encrypted PDF is opened.

The built modules are committed in `public/wasm/`, so the app builds with
Node alone. After changing anything under `rust/`, rebuild them:

```bash
rustup target add wasm32-unknown-unknown   # once
npm run build:wasm
(cd rust && cargo test)
```

### Layout

- `src/components/PdfEditor.tsx` — the editor.
- `src/lib/exportPdf.ts` — builds the final PDF with pdf-lib (runs in the
  browser; also unit-tested in Node).
- `src/lib/browserExport.ts` — browser-only parts: image normalisation, font
  loading, scan simulation, download.
- `src/lib/pdfPlacement.ts` — coordinate mapping, text layout, validation.
- `src/lib/shapes.ts` — shape, line and arrow geometry shared by the editor
  and the export.
- `src/lib/pixels.ts`, `src/lib/pdfDecrypt.ts` — loading and calling the
  WebAssembly modules.
- `src/lib/pageModel.ts`, `snap.ts`, `dateFormat.ts` — page ranges and page
  operations, alignment snapping, date formatting.
- `src/lib/assetUrl.ts` — URLs of files in `public/` when served from a
  sub-path.
- `src/lib/storage.ts` — IndexedDB autosave and signature library.

pdf.js is loaded from its legacy build so the app also works in browsers that
are a few versions old.

## Contributing

Issues and pull requests are welcome. Please run the checks above before
opening a pull request, and don't attach PDFs that contain personal details.

## License

[MIT](LICENSE). Bundled third-party files keep their own licenses: the DejaVu
fonts (`public/fonts/DejaVu-LICENSE.txt`) and the Rust crates compiled into the
WebAssembly modules (`public/wasm/THIRD-PARTY-LICENSES.txt`).
