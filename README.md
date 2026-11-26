# Kagiz

A desktop PDF editor for Windows. It reads, annotates, edits, organises, signs,
protects and converts PDF files, and everything happens on your own computer:
no account, no upload, no network access.

## Install

1. Open the [latest release](../../releases/latest).
2. Download `Kagiz-Setup-<version>.exe` and run it.

Windows 10 or 11, 64-bit. It installs for the current user only, so it does not
ask for administrator rights.

The installer is not code-signed. Windows SmartScreen may therefore show
"Windows protected your PC" the first time; choose **More info**, then
**Run anyway**.

To open PDFs with Kagiz by default: right-click a PDF, **Open with**,
**Choose another app**, pick Kagiz and choose **Always**.

## What it does

- **Read**: continuous, two-page and single-page layouts, full screen and
  presentation, night mode, bookmarks, links, search with options, document tabs.
- **Annotate**: highlight, underline, strike through, pen, shapes, text boxes,
  callouts, sticky notes, stamps, pictures, drawn or typed signatures. Annotations
  are saved as standard PDF annotations and stay editable when the file is reopened.
- **Edit content**: change, move or delete existing text and pictures, add text,
  pictures and links, find and replace.
- **Pages**: reorder, rotate, delete, extract, duplicate, combine files, split,
  crop, resize, page labels, headers and footers, Bates numbers, watermarks.
- **Forms**: fill in, create fields, import and export form data.
- **Protect**: password protection, redaction, removal of hidden information,
  certificate-based digital signatures and their validation.
- **Convert**: offline text recognition (OCR, English and Azerbaijani), export to
  Word, CSV, images and plain text, reduce file size, compare two PDFs.
- **Other**: print, measure distances and areas, recent files, recovery copies of
  unsaved work, light and dark appearance.

Press `Ctrl+K` in the app to search every command.

## Status

Version 0.9. The features are tested inside the app itself, including checks of
the files it writes. Not yet verified: how files written by Kagiz look in other
PDF editors, and files encrypted by other tools. Not included: PDF/A, layers,
batch processing, scanner input, creating PDFs from Office documents.

## Build from source

Requires Node.js 22 or newer.

```
npm install
npm run dev        # the app in a browser at http://localhost:5273
npm run desktop    # the desktop app, unpackaged
npm run dist       # the Windows installer, in release/
```

The code is TypeScript and React. Each capability lives in its own folder under
`src/features/`; `src/features/README.md` explains how they plug in and how the
test harness (`scripts/ui-test.mjs`) drives the real app.

## Built with

[pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0) for rendering,
[pdf-lib](https://github.com/cantoo-scribe/pdf-lib) (MIT) for writing,
[Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0) for text
recognition, [Electron](https://www.electronjs.org/) (MIT) for the desktop shell,
[Noto Sans](https://fonts.google.com/noto) and
[IBM Plex Sans](https://github.com/IBM/plex) (SIL Open Font License) for type.

## License

[MIT](LICENSE). The libraries and fonts listed above keep their own licenses.
