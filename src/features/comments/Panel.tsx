// The Comments side panel: every annotation, grouped by page. Loaded the first time
// the panel is opened.
import { useEffect, useMemo, useRef, useState } from "react";
import { MessageSquare } from "lucide-react";
import { getSource, state, useStore, type PageRef } from "../app";
import {
  bounds,
  KIND_LABEL,
  labelOf,
  pointsOf,
  replaceAnnot,
  useAnnotUi,
  type Annot,
  type AnnotKind,
} from "../../annot";
import { fitText } from "../../engine/fonts";
import { annotIcon, KIND_ICON } from "../../ui/Dock";
import { fileCache } from "./cache";
import "./comments.css";

/** An annotation that was already in the opened file (read with pdf.js, shown read-only). */
export interface FileAnnot {
  key: string;
  subtype: string;
  text: string;
  author: string;
  color: string | null;
  /** top of its rectangle, in page view points (for scrolling to it) */
  y: number;
}

const SKIP = new Set(["Link", "Widget", "Popup"]);

const SUBTYPE_LABEL: Record<string, string> = {
  Text: "Note",
  FreeText: "Text box",
  Highlight: "Highlight",
  Underline: "Underline",
  StrikeOut: "Strikethrough",
  Squiggly: "Squiggly underline",
  Ink: "Pen drawing",
  Square: "Rectangle",
  Circle: "Ellipse",
  Line: "Line",
  Polygon: "Polygon",
  PolyLine: "Polyline",
  Stamp: "Stamp",
  Caret: "Insert text",
  FileAttachment: "Attached file",
  Sound: "Sound",
  Redact: "Redaction mark",
};

/** The tool icon that matches a PDF annotation subtype. */
const SUBTYPE_KIND: Record<string, AnnotKind> = {
  Text: "note",
  FreeText: "text",
  Highlight: "highlight",
  Underline: "underline",
  StrikeOut: "strike",
  Squiggly: "underline",
  Ink: "ink",
  Square: "rect",
  Circle: "ellipse",
  Line: "line",
  Polygon: "polygon",
  PolyLine: "polyline",
  Stamp: "stamp",
};

const hex = (c: ArrayLike<number> | null | undefined) =>
  c && c.length >= 3
    ? `#${Array.from(c)
        .slice(0, 3)
        .map((v) => Math.round(v).toString(16).padStart(2, "0"))
        .join("")}`
    : null;

/** Page view rotation and a converter to view points, for one page. */
async function pageView(p: PageRef) {
  const proxy = await getSource(p.srcId).pdf.getPage(p.index + 1);
  return proxy.getViewport({
    scale: 1,
    rotation: (proxy.rotate + p.rot) % 360,
  });
}

function fileAnnots(p: PageRef): Promise<FileAnnot[]> {
  const id = `${p.srcId}:${p.index}:${p.rot}`;
  let hit = fileCache.get(id);
  if (!hit) {
    hit = (async () => {
      const proxy = await getSource(p.srcId).pdf.getPage(p.index + 1);
      const vp = proxy.getViewport({
        scale: 1,
        rotation: (proxy.rotate + p.rot) % 360,
      });
      const list = (await proxy.getAnnotations({
        intent: "display",
      })) as Record<string, unknown>[];
      return list
        .filter((a) => !SKIP.has(String(a.subtype)))
        .map((a, i) => {
          const rect = (a.rect as number[]) ?? [0, 0, 0, 0];
          const ys = [
            vp.convertToViewportPoint(rect[0], rect[1])[1],
            vp.convertToViewportPoint(rect[2], rect[3])[1],
          ];
          const contents =
            (a.contentsObj as { str?: string } | undefined)?.str ??
            (a.contents as string | undefined) ??
            "";
          const title = (a.titleObj as { str?: string } | undefined)?.str ?? "";
          return {
            key: `${id}:${i}`,
            subtype: String(a.subtype),
            text: contents,
            author: title,
            color: hex(a.color as ArrayLike<number> | null),
            y: Math.min(...ys),
          };
        });
    })().catch(() => []);
    fileCache.set(id, hit);
  }
  return hit;
}

/** Shows the page, scrolls to the annotation and selects it. */
async function reveal(a: Annot) {
  const s = state();
  const i = s.pages.findIndex((p) => p.key === a.pageKey);
  if (i < 0) return;
  if (s.mode !== "read") s.setMode("read");
  if (s.tool !== "select") s.setTool("select");
  let y: number | undefined;
  try {
    const vp = await pageView(s.pages[i]);
    const b = bounds(pointsOf(a));
    y = Math.min(
      vp.convertToViewportPoint(b[0], b[3])[1],
      vp.convertToViewportPoint(b[2], b[1])[1],
    );
  } catch {
    y = undefined;
  }
  state().goTo(i, y);
  state().selectAnnot(a.id);
}

/** The text of a note or text box, editable right in the list. One undo step per edit. */
function InlineText({ a }: { a: Annot }) {
  const [v, setV] = useState(a.text ?? "");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setV(a.text ?? ""), [a.text]);
  // grow with the text
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [v]);
  const save = () => {
    if (v === (a.text ?? "")) return;
    if (!v.trim() && a.kind !== "note") {
      setV(a.text ?? "");
      return;
    }
    const next = { ...a, text: v };
    replaceAnnot(a.kind === "note" ? next : fitText(next));
  };
  return (
    <textarea
      ref={ref}
      className="input cm-text"
      rows={1}
      value={v}
      placeholder={a.kind === "note" ? "Empty note: type a comment" : ""}
      aria-label={`${KIND_LABEL[a.kind]} text`}
      onChange={(e) => setV(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setV(a.text ?? "");
          e.currentTarget.blur();
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function CommentsPanel() {
  const pages = useStore((s) => s.pages);
  const annots = useStore((s) => s.annots);
  const selected = useStore((s) => s.selAnnot);
  const editing = useAnnotUi((s) => s.editing);
  const [inFile, setInFile] = useState<Record<string, FileAnnot[]>>({});

  useEffect(() => {
    let live = true;
    void Promise.all(
      pages.map(async (p) => [p.key, await fileAnnots(p)] as const),
    ).then((rows) => {
      if (live) setInFile(Object.fromEntries(rows));
    });
    return () => {
      live = false;
    };
  }, [pages]);

  const groups = useMemo(
    () =>
      pages
        .map((p, i) => ({
          page: p,
          index: i,
          mine: annots.filter((a) => a.pageKey === p.key),
          file: inFile[p.key] ?? [],
        }))
        .filter((g) => g.mine.length || g.file.length),
    [pages, annots, inFile],
  );

  const total = groups.reduce((n, g) => n + g.mine.length + g.file.length, 0);

  if (!total) {
    return (
      <div className="side-scroll">
        <p className="side-empty">
          Nothing to list yet. Highlight text (H), add a sticky note (N) or a
          text box (T) with the tools next to the page, and every annotation
          shows up here, page by page.
        </p>
      </div>
    );
  }

  return (
    <div className="side-scroll cm-list">
      <p className="cm-count">
        {total} {total === 1 ? "annotation" : "annotations"}
      </p>
      {groups.map((g) => (
        <section key={g.page.key} aria-label={`Page ${g.index + 1}`}>
          <h3 className="cm-page">Page {g.index + 1}</h3>
          {g.mine.map((a) => {
            const Icon = annotIcon(a);
            const textual =
              a.kind === "text" || a.kind === "callout" || a.kind === "note";
            const typing = editing?.annot.id === a.id;
            return (
              <div
                key={a.id}
                className="cm-item"
                aria-current={a.id === selected ? "true" : undefined}
              >
                <button
                  type="button"
                  className="cm-head"
                  onClick={() => void reveal(a)}
                  title="Show on the page"
                >
                  <span className="cm-icon" aria-hidden>
                    <Icon size={15} />
                  </span>
                  <span className="cm-kind">{labelOf(a)}</span>
                  {a.kind !== "stamp" && (
                    <span
                      className="cm-dot"
                      style={{ background: a.color }}
                      aria-hidden
                    />
                  )}
                </button>
                {a.excerpt && (
                  <p className="cm-excerpt" title={a.excerpt}>
                    “{a.excerpt}”
                  </p>
                )}
                {textual &&
                  (typing ? (
                    <p className="cm-note">Typing on the page…</p>
                  ) : (
                    <InlineText a={a} />
                  ))}
              </div>
            );
          })}
          {g.file.map((f) => {
            const kind = SUBTYPE_KIND[f.subtype];
            const Icon = kind ? KIND_ICON(kind) : MessageSquare;
            return (
              <div key={f.key} className="cm-item is-file">
                <button
                  type="button"
                  className="cm-head"
                  onClick={() => state().goTo(g.index, f.y)}
                  title="Show on the page"
                >
                  <span className="cm-icon" aria-hidden>
                    <Icon size={15} />
                  </span>
                  <span className="cm-kind">
                    {SUBTYPE_LABEL[f.subtype] ?? f.subtype}
                  </span>
                  <span className="cm-tag">In the file</span>
                  {f.color && (
                    <span
                      className="cm-dot"
                      style={{ background: f.color }}
                      aria-hidden
                    />
                  )}
                </button>
                {(f.text || f.author) && (
                  <p className="cm-file-text">
                    {f.text}
                    {f.author && <span className="cm-author">{f.author}</span>}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      ))}
      {groups.some((g) => g.file.length) && (
        <p className="cm-foot">
          Annotations marked “In the file” were saved in the document before it
          was opened. They are shown as they are and cannot be edited here.
        </p>
      )}
    </div>
  );
}
