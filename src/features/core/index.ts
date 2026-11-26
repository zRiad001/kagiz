// Built-in commands: everything the shell itself can do, exposed to the menu,
// the palette and the keyboard through the same registry the other features use.
import {
  ChevronsLeftRight,
  FilePlus2,
  FolderOpen,
  LayoutGrid,
  Maximize,
  MoveHorizontal,
  PanelLeft,
  Redo2,
  Ruler,
  Save,
  SaveAll,
  Search,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStore } from '../../store';
import type { Feature } from '../api';

const s = () => useStore.getState();

const feature: Feature = {
  id: 'core',
  commands: [
    { id: 'file.open', title: 'Open', group: 'file', icon: FolderOpen, shortcut: 'Ctrl+O', needsDoc: false, run: () => s().openPicker('replace') },
    { id: 'file.save', title: 'Save', group: 'file', icon: Save, shortcut: 'Ctrl+S', run: () => s().save(false) },
    { id: 'file.close', title: 'Close document', group: 'file', icon: X, shortcut: 'Ctrl+W', run: () => s().closeDocument() },
    { id: 'file.saveAs', title: 'Save as', group: 'file', icon: SaveAll, shortcut: 'Ctrl+Shift+S', run: () => s().save(true) },
    {
      id: 'pages.organise',
      title: 'Organise pages',
      description: 'Reorder, rotate, delete and extract pages',
      group: 'pages',
      icon: LayoutGrid,
      run: () => s().setMode('pages'),
    },
    {
      id: 'pages.insertPdf',
      title: 'Insert pages from a PDF',
      description: 'Add the pages of another PDF after the selected page',
      group: 'pages',
      icon: FilePlus2,
      keywords: 'merge combine append',
      run: () => s().openPicker('insert'),
    },
    { id: 'edit.undo', title: 'Undo', group: 'edit', icon: Undo2, shortcut: 'Ctrl+Z', hidden: true, enabled: () => s().past.length > 0, run: () => s().undo() },
    { id: 'edit.redo', title: 'Redo', group: 'edit', icon: Redo2, shortcut: 'Ctrl+Y', hidden: true, enabled: () => s().future.length > 0, run: () => s().redo() },
    { id: 'edit.find', title: 'Find text', group: 'edit', icon: Search, shortcut: 'Ctrl+F', hidden: true, run: () => s().setSearchOpen(true) },
    { id: 'view.zoomIn', title: 'Zoom in', group: 'view', icon: ZoomIn, shortcut: 'Ctrl+=', run: () => s().setZoom(s().zoom * 1.2) },
    { id: 'view.zoomOut', title: 'Zoom out', group: 'view', icon: ZoomOut, shortcut: 'Ctrl+-', run: () => s().setZoom(s().zoom / 1.2) },
    { id: 'view.actual', title: 'Actual size', group: 'view', icon: ChevronsLeftRight, shortcut: 'Ctrl+1', run: () => s().setZoom(1) },
    { id: 'view.fitWidth', title: 'Fit width', group: 'view', icon: MoveHorizontal, shortcut: 'Ctrl+2', run: () => s().setFit('width') },
    { id: 'view.fitPage', title: 'Fit page', group: 'view', icon: Maximize, shortcut: 'Ctrl+0', run: () => s().setFit('page') },
    { id: 'view.rulers', title: 'Show or hide rulers and grid', group: 'view', icon: Ruler, shortcut: 'Ctrl+R', keywords: 'mm millimetre measure', run: () => s().toggleRulers() },
    { id: 'view.sidebar', title: 'Show or hide the side panel', group: 'view', icon: PanelLeft, shortcut: 'F4', run: () => s().toggleRail() },
  ],
};

export default feature;
