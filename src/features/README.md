# Writing a feature

Kagiz is a desktop PDF editor (Vite + React 19 + TypeScript, pdf.js for rendering,
`@cantoo/pdf-lib` for writing, Electron shell). The goal is feature parity with
Acrobat Pro and PDF-XChange Editor, in our own visual design.

Everything beyond the core viewer is a **feature**: one folder under `src/features/`
whose `index.ts` or `index.tsx` default-exports a `Feature` (see `api.ts`). Features
are discovered automatically. **Adding a feature never requires editing a shared file.**

```
src/features/watermark/
  index.tsx      default export: Feature (commands, panels, layers, filters)
  Dialog.tsx     its dialog
  watermark.css  its own styles, imported by index.tsx
```

## Rules that keep parallel work safe

1. Only create or edit files you were given ownership of. Never edit `package.json`,
   `src/styles.css`, `src/ui/kit.*`, `src/store.ts`, `src/features/api.ts`,
   `src/features/app.ts`, `src/i18n.ts` or another feature's folder unless your brief
   says you own that file. If you need something from a file you do not own, work
   around it inside your own files and list the request in your final report.
2. Never run `npm install`. These libraries are already installed: `@cantoo/pdf-lib`,
   `pdfjs-dist`, `@pdf-lib/fontkit`, `@expo-google-fonts/noto-sans` (TTF files),
   `tesseract.js`, `@tesseract.js-data/eng`, `@tesseract.js-data/aze`, `docx`,
   `fflate`, `diff`, `lucide-react`, `zustand`. If you truly need another one, say so
   in your report instead of installing it.
3. Everything the user reads is English: sentence case, plain words, no jargon.
   Code comments are English too. Feature strings live in the feature's own files.
4. Other people are editing the same project at the same time. `npx tsc --noEmit`
   may show errors in files that are not yours: ignore those, fix every error in yours.
5. Do not start dev servers, do not build installers, do not use git.

## What a feature can contribute (`api.ts`)

| Field | Use it for |
|---|---|
| `commands` | Anything the user can trigger. Shows up in **All tools**, the command palette (Ctrl+K), the Menu (`group: 'file'` or `'view'`) and can have a `shortcut`. |
| `sidePanels` | A tab in the left navigation pane (Bookmarks, Comments...). |
| `pageLayers` | A component drawn over every visible page (form fields, links, redaction marks). Gets the page, its pdf.js proxy, a 1x viewport for coordinate conversion and the current scale. |
| `overlays` | Components mounted once at the app root (a mode bar, a floating panel, a global listener). |
| `sourceFilter` | Rewrite a source file just before it is merged into the output (bake form values). |
| `saveFilter` | Last touch on the output right before a real Save (encryption). |
| `onDocumentChange` | Reset per-document state when another file is opened. |

Keep per-feature state in your own small zustand store inside your folder.

**Pointer tools.** `state().tool` (a plain string) says who owns the pointer on the
page. `'select'` is the default; the annotation tools use their kind (`'highlight'`,
`'ink'`...). A feature with its own page tool picks a namespaced id (`'redact.area'`),
turns it on with `state().setTool(id)`, and its page layer captures the pointer only
while `tool` equals that id. Esc already returns to `'select'`. Never leave two tools
active at once.

**Page layers** are absolutely positioned over the page: give your root element the
class `page-layer` (inset 0, `pointer-events: none`) and switch pointer events on
only for the parts, or the moments, that need them. Wrap `setPointerCapture` in a
try/catch.

`emptyState` adds a block to the start sheet shown when no document is open.

## What a feature may call (`app.ts`)

Import from `../app` (and types from `../api`). The important ones:

- `transformDocument(label, async (doc, progress) => { ... })` — **the** way to change
  document content. `doc` is a pdf-lib `PDFDocument` of the current document
  (page edits and annotations already baked in). Your edit becomes one undo step.
- `currentPdfBytes()`, `openCurrentPdf()` (temporary pdf.js document, call `close()`),
  `renderPage(page, pxPerPt)`, `renderProxy(proxy, pxPerPt)`, `canvasToBytes(...)`.
- `withBusy(label, async (progress) => ...)` — busy indicator + error toast for long tasks.
- `state()` / `useStore` — the app store. Useful fields: `pages` (`PageRef[]`),
  `selected` (keys of pages selected in the organiser), `current` (index of the page
  in view), `annots`, `docName`, `zoom`, `mode`. Useful actions: `editPages(pages, annots?)`
  (one undoable change of the page list), `insertDocument(name, bytes, at?)`,
  `replaceDocument(bytes)`, `goTo(pageIndex)`, `setMode('read' | 'pages')`,
  `setSidebar(id)`, `markDirty()`, `notify(text, kind)`.
- `targetPages()` — indexes of the pages selected in the organiser, or all pages.
- `pickFiles(kind, multiple)`, `saveFile({ suggestedName, bytes, kind })`,
  `saveFiles(files, zipName)`, `openExternal(url)` — file access that works in the
  desktop app and in the browser. Never touch `window.desktop` or Electron directly.
- UI kit (re-exported from `src/ui/kit.tsx`): `Dialog`, `openDialog`, `confirmDialog`,
  `promptDialog`, `Field`, `TextInput`, `NumberInput`, `Select`, `Checkbox`,
  `Segmented`, `Slider`, `Swatches`, `Button`, `IconButton`, `openMenu`,
  `parsePageRange`. Icons come from `lucide-react`.

A page in this app is a `PageRef` (`src/doc.ts`): a reference to page `index` of a
source file plus a user rotation `rot`. `getSource(page.srcId)` gives the source's
bytes and its pdf.js document. Coordinates: PDF user space is in points
(1/72 inch), origin bottom-left; `MM` (points per millimetre) is exported from `app.ts`.

## A complete small feature

```tsx
// src/features/example/index.tsx
import { useState } from 'react';
import { Stamp } from 'lucide-react';
import { rgb, StandardFonts } from '@cantoo/pdf-lib';
import type { Feature } from '../api';
import { Dialog, Field, TextInput, notify, openDialog, transformDocument } from '../app';

function StampDialog({ close }: { close: (text?: string) => void }) {
  const [text, setText] = useState('DRAFT');
  return (
    <Dialog title="Stamp every page" onClose={() => close()} onSubmit={() => close(text)} submitLabel="Stamp pages" submitDisabled={!text.trim()}>
      <Field label="Text">
        <TextInput value={text} onChange={setText} autoFocus />
      </Field>
    </Dialog>
  );
}

const feature: Feature = {
  id: 'example',
  commands: [
    {
      id: 'example.stamp',
      title: 'Stamp every page',
      description: 'Print a short text in the corner of each page',
      group: 'edit',
      icon: Stamp,
      run: async () => {
        const text = await openDialog<string>((close) => <StampDialog close={close} />);
        if (!text) return;
        const ok = await transformDocument('Stamping pages', async (doc) => {
          const font = await doc.embedFont(StandardFonts.HelveticaBold);
          for (const page of doc.getPages()) page.drawText(text, { x: 24, y: 24, size: 14, font, color: rgb(0.7, 0.1, 0.1) });
        });
        if (ok) notify('Pages stamped');
      },
    },
  ],
};

export default feature;
```

## Interface rules (the user cares a lot about these)

The app must feel familiar to someone coming from Acrobat or PDF-XChange, and be
easy for someone who has never used either.

- **One dialog, one job.** Title = what will happen ("Add watermark"). The action
  button repeats that verb ("Add watermark"), never "OK" or "Submit". `Dialog`
  already places buttons the Windows way (action first, Cancel last, right-aligned)
  and wires Enter and Esc. Put a rarely used extra action in `footerStart`.
- **Sensible defaults.** The dialog must be usable by pressing Enter straight away.
  Remember the user's last choices for the session (module-level variable).
- **Show the result before committing** where it is cheap: a small live preview of
  the first affected page beats five explanatory sentences.
- **Units are visible** (mm, %, pt, pages). Lengths the user types are millimetres.
- **Page ranges** use one text box with the hint `e.g. 1-3, 5, 8-` and `parsePageRange`.
  Empty means all pages. Mark invalid input with `invalid` and disable the action.
- **Every action can be undone** with Ctrl+Z (use `transformDocument` / `editPages`).
  Destructive things that cannot be undone (overwriting files) ask first with
  `confirmDialog({ danger: true })`.
- **Say what happened** with `notify('Watermark added')`: past tense, same verb as
  the button. Errors say what went wrong and what to do, without apologising.
- **Never leave a dead end**: an empty panel explains what would appear there and
  how to make it appear (`<p className="side-empty">`).
- **Keyboard**: everything reachable by Tab; visible focus is already styled. Icon-only
  buttons use `IconButton` (it sets the label and tooltip).
- **Design language**: use the tokens from `src/styles.css` (`--mat`, `--paper`,
  `--panel`, `--panel-2`, `--line`, `--ink`, `--ink-2`, `--ink-3`, `--mark`,
  `--mark-deep`, `--danger`). The single accent, highlighter yellow (`--mark`), means
  *active / selected / found* and nothing else. No new colours, no gradients, no
  shadows other than the ones already used, no emoji, no ALL CAPS labels. Dense but
  calm: 13px text, 30px controls, 6px radius. Existing classes you can reuse:
  `btn`, `icon-btn`, `input`, `group` + `group-title` (titled block in a dialog),
  `side-scroll`, `side-empty`, `sep`.
- Do not copy Adobe's or Tracker's names, icons or artwork. Same capabilities and
  familiar placement, our own look.

## Testing your work for real

A dev server is already running at http://localhost:5273 (do not start another).
`scripts/ui-test.mjs` launches the real app off-screen, runs your steps with real
mouse and keyboard input, and can take screenshots you can then open with the Read tool:

```
node scripts/ui-test.mjs path/to/steps.json
```

Read the header of `scripts/ui-test.mjs` for the step format and the `T` helpers.
Keep your step files and screenshots in your own scratch folder (the brief names it),
not in the project. Notes:

- The window is 1320 x 880 CSS pixels; screenshots are 1.5x that. Divide screenshot
  pixel positions by 1.5 before using them in `click` / `drag` steps, or better, get
  positions with `T.rect(selector)`.
- The app opens with a six-page sample (A4 portrait x4, one A4 landscape, one A5),
  every page has selectable text.
- The dev server hot-reloads everyone's edits. If the app fails to load because
  another person's file is mid-edit, wait a minute and try again; a feature that
  throws while loading is skipped and reported in the console, it does not take the
  app down.
- Look at your screenshots critically: alignment, clipped text, cramped spacing,
  a button in an odd place. Fix what you would be embarrassed to ship.
- Always verify the *file*, not only the screen: after your action, load the bytes
  from `T.pdf()` with pdf-lib (`T.lib()`) or pdf.js and check the change is really there.

## Final report

End with: what you built (commands, panels, shortcuts), what you verified and how,
what you could not finish or verify, and any change you need in a file you do not own.
Be exact about what is untested; an honest gap is far more useful than a confident guess.
