// Comments: the list of every annotation, grouped by page, and the annotation tools
// as commands (All tools view and the command palette). The panel loads when opened.
import {
  Highlighter,
  MessageSquare,
  Pencil,
  StickyNote,
  Type,
  type LucideIcon,
} from "lucide-react";
import { lazyComponent, type Command, type Feature } from "../api";
import { state, useStore } from "../app";
import { bindStore, useAnnotUi, type Tool } from "../../annot";
import { TOOL_DEFS } from "../../ui/Dock";
import { fileCache } from "./cache";

bindStore(useStore);

const CommentsPanel = lazyComponent(() => import("./Panel").then((m) => m.CommentsPanel));

/* ---------- commands ---------- */

const toolCommand = (
  tool: Tool,
  title: string,
  description: string,
  icon: LucideIcon,
  hidden = false,
): Command => ({
  id: `annot.${tool}`,
  title,
  description: `${description}${TOOL_DEFS[tool].key ? `. Key: ${TOOL_DEFS[tool].key}` : ""}`,
  group: "review",
  icon,
  hidden,
  keywords: "annotation comment markup",
  run: () => {
    const s = state();
    if (s.mode !== "read") s.setMode("read");
    s.setTool(tool);
  },
});

const feature: Feature = {
  id: "comments",
  sidePanels: [
    {
      id: "comments",
      title: "Comments",
      icon: MessageSquare,
      order: 3,
      width: 280,
      component: CommentsPanel,
    },
  ],
  commands: [
    toolCommand("text", "Add text box", "Type text anywhere on a page", Type),
    toolCommand(
      "note",
      "Add sticky note",
      "Pin a comment to a spot on the page",
      StickyNote,
    ),
    toolCommand(
      "highlight",
      "Highlight text",
      "Mark selected text with a highlighter colour",
      Highlighter,
    ),
    toolCommand(
      "ink",
      "Draw with the pen",
      "Draw freehand on the page",
      Pencil,
    ),
    toolCommand(
      "callout",
      "Add callout",
      "A text box with an arrow pointing at something",
      TOOL_DEFS.callout.icon,
      true,
    ),
    toolCommand(
      "underline",
      "Underline text",
      "Underline selected text",
      TOOL_DEFS.underline.icon,
      true,
    ),
    toolCommand(
      "strike",
      "Strike through text",
      "Cross out selected text",
      TOOL_DEFS.strike.icon,
      true,
    ),
    toolCommand(
      "eraser",
      "Erase pen strokes",
      "Remove pen strokes by dragging across them",
      TOOL_DEFS.eraser.icon,
      true,
    ),
    toolCommand(
      "rect",
      "Draw rectangle",
      "Draw a rectangle",
      TOOL_DEFS.rect.icon,
      true,
    ),
    toolCommand(
      "ellipse",
      "Draw ellipse",
      "Draw an ellipse or circle",
      TOOL_DEFS.ellipse.icon,
      true,
    ),
    toolCommand(
      "cloud",
      "Draw cloud",
      "Draw a cloud outline around something",
      TOOL_DEFS.cloud.icon,
      true,
    ),
    toolCommand(
      "polygon",
      "Draw polygon",
      "Click corners, double-click to finish",
      TOOL_DEFS.polygon.icon,
      true,
    ),
    toolCommand(
      "line",
      "Draw line",
      "Draw a straight line",
      TOOL_DEFS.line.icon,
      true,
    ),
    toolCommand(
      "arrow",
      "Draw arrow",
      "Draw an arrow",
      TOOL_DEFS.arrow.icon,
      true,
    ),
    toolCommand(
      "polyline",
      "Draw polyline",
      "Click points, double-click to finish",
      TOOL_DEFS.polyline.icon,
      true,
    ),
    {
      id: "comments.show",
      title: "Show comments",
      description: "List every annotation, page by page",
      group: "review",
      icon: MessageSquare,
      run: () => state().setSidebar("comments"),
    },
  ],
  onDocumentChange: () => {
    fileCache.clear();
    useAnnotUi.setState({ editing: null });
  },
};

export default feature;
