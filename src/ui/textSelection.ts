// Text in the text layer is a pile of absolutely positioned spans. Left alone, a
// selection that passes over empty paper jumps to an unrelated part of the page.
// The fix (the same idea pdf.js uses in its own viewer): while selecting, a filler
// element sits right after the span the selection currently ends in, and catches
// the pointer wherever there is no text.

const ends = new WeakMap<Element, HTMLDivElement>();
let prev: Range | null = null;
let pointerDown = false;

function endOf(layer: Element): HTMLDivElement {
  let end = ends.get(layer);
  if (!end || !layer.contains(end)) {
    end = document.createElement('div');
    end.className = 'endOfContent';
    layer.append(end);
    ends.set(layer, end);
  }
  return end;
}

function reset(layer: Element) {
  const end = ends.get(layer);
  if (end && layer.contains(end)) {
    layer.append(end);
    end.style.width = '';
    end.style.height = '';
    end.style.userSelect = '';
  }
  layer.classList.remove('selecting');
}

const resetAll = () => document.querySelectorAll('.textLayer.selecting').forEach(reset);

let installed = false;
export function installTextSelection() {
  if (installed) return;
  installed = true;

  document.addEventListener('pointerdown', (e) => {
    pointerDown = true;
    const layer = (e.target as Element | null)?.closest?.('.textLayer');
    if (layer) {
      endOf(layer);
      layer.classList.add('selecting');
    }
  });
  document.addEventListener('pointerup', () => {
    pointerDown = false;
    resetAll();
  });
  window.addEventListener('blur', () => {
    pointerDown = false;
    resetAll();
  });

  document.addEventListener('selectionchange', () => {
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0) {
      resetAll();
      prev = null;
      return;
    }
    const range = sel.getRangeAt(0);
    for (const layer of document.querySelectorAll('.textLayer')) {
      if (range.intersectsNode(layer)) {
        endOf(layer);
        layer.classList.add('selecting');
      } else if (!pointerDown) {
        reset(layer);
      }
    }

    // Which end of the selection is the user moving?
    const movingStart =
      !!prev &&
      (range.compareBoundaryPoints(Range.END_TO_END, prev) === 0 ||
        range.compareBoundaryPoints(Range.START_TO_END, prev) === 0);
    let anchor: Node | null = movingStart ? range.startContainer : range.endContainer;
    if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
    if (!movingStart && range.endOffset === 0) {
      // The range ends just before a node: step back to the last node with content.
      do {
        while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
        anchor = anchor ? anchor.previousSibling : null;
      } while (anchor && !anchor.childNodes.length);
    }
    const parent = anchor?.parentElement;
    const layer = parent?.closest('.textLayer');
    const end = layer ? ends.get(layer) : undefined;
    if (anchor && parent && layer && end && layer.contains(end)) {
      end.style.width = (layer as HTMLElement).style.width;
      end.style.height = (layer as HTMLElement).style.height;
      end.style.userSelect = 'text';
      parent.insertBefore(end, movingStart ? anchor : anchor.nextSibling);
    }
    prev = range.cloneRange();
  });
}
