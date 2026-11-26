import { Button, Checkbox, Dialog, Field, Segmented, Select, confirmDialog, notify, useStore } from '../app';
import { canSetAppearance, canSetGraphics, type Appearance, type Graphics } from '../../platform';
import { LAYOUTS } from '../view-modes/store';
import { usePrefs, type LayoutStart, type PanelStart, type ZoomStart } from './store';
import './preferences.css';

const APPEARANCES: { value: Appearance; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const GRAPHICS: { value: Graphics; label: string }[] = [
  { value: 'smooth', label: 'Smooth scrolling' },
  { value: 'saver', label: 'Memory saver' },
];

const ZOOMS: { value: ZoomStart; label: string }[] = [
  { value: 'width', label: 'Fit width' },
  { value: 'page', label: 'Fit page' },
  { value: 'actual', label: 'Actual size' },
  { value: 'last', label: 'Keep the last one I used' },
];

const LAYOUT_OPTIONS: { value: LayoutStart; label: string }[] = [
  ...LAYOUTS.map((l) => ({ value: l.id as LayoutStart, label: l.short })),
  { value: 'last', label: 'Keep the last one I used' },
];

const PANELS: { value: PanelStart; label: string }[] = [
  { value: 'pages', label: 'Pages' },
  { value: 'bookmarks', label: 'Bookmarks if the document has any, else Pages' },
  { value: 'closed', label: 'Closed' },
  { value: 'keep', label: 'Keep it as it was' },
];

export function PreferencesDialog({ close }: { close: () => void }) {
  const p = usePrefs();

  const restore = async () => {
    const ok = await confirmDialog({
      title: 'Restore default preferences?',
      body: 'Appearance, graphics, the open-document settings, rulers and saving all go back to how Kagiz first came. Your documents are not touched.',
      action: 'Restore defaults',
    });
    if (!ok) return;
    await p.reset();
    useStore.setState({ rulers: false });
    notify('Preferences restored to defaults');
  };

  return (
    <Dialog
      title="Preferences"
      onClose={close}
      cancelLabel="Done"
      width={540}
      footerStart={
        <Button variant="quiet" onClick={() => void restore()}>
          Restore defaults
        </Button>
      }
    >
      <div className="prefs">
        {canSetAppearance && (
          <section className="group" aria-labelledby="pref-appearance">
            <h3 className="group-title" id="pref-appearance">
              Appearance
            </h3>
            <div className="field">
              <span className="field-label">Theme</span>
              <span className="field-control">
                <Segmented label="Theme" value={p.appearance} onChange={(v) => void p.setAppearance(v)} options={APPEARANCES} />
              </span>
              <span className="field-hint">System follows Windows. A change applies to every open window.</span>
            </div>
          </section>
        )}

        <section className="group" aria-labelledby="pref-open">
          <h3 className="group-title" id="pref-open">
            When a document opens
          </h3>
          <Field label="Zoom">
            <Select value={p.zoom} onChange={(zoom) => p.set({ zoom })} options={ZOOMS} />
          </Field>
          <Field label="Page layout">
            <Select value={p.layout} onChange={(layout) => p.set({ layout })} options={LAYOUT_OPTIONS} />
          </Field>
          <Field label="Side panel">
            <Select value={p.panel} onChange={(panel) => p.set({ panel })} options={PANELS} />
          </Field>
        </section>

        <section className="group" aria-labelledby="pref-rulers">
          <h3 className="group-title" id="pref-rulers">
            Rulers and grid
          </h3>
          <Checkbox
            label="Show rulers and grid when Kagiz starts"
            hint="You can still switch them on or off at any time with Ctrl+R."
            checked={p.rulers}
            onChange={(rulers) => {
              p.set({ rulers });
              useStore.setState({ rulers });
            }}
          />
        </section>

        {canSetGraphics && (
          <section className="group" aria-labelledby="pref-performance">
            <h3 className="group-title" id="pref-performance">
              Performance
            </h3>
            <div className="field">
              <span className="field-label">Graphics</span>
              <span className="field-control">
                <Segmented label="Graphics" value={p.graphics} onChange={(v) => void p.setGraphics(v)} options={GRAPHICS} />
              </span>
              <span className="field-hint">
                Smooth scrolling draws with the graphics card. Memory saver uses about a third less memory, but scrolling is noticeably less
                fluid, most of all on high-refresh screens.
                {p.graphics !== p.graphicsRunning && <b className="pref-restart"> Close and reopen Kagiz to apply this.</b>}
              </span>
            </div>
          </section>
        )}

        <section className="group" aria-labelledby="pref-saving">
          <h3 className="group-title" id="pref-saving">
            Saving
          </h3>
          <Checkbox
            label="Keep a recovery copy while I work"
            hint="Saves a hidden copy of unsaved changes every couple of minutes, so you can get them back after a crash."
            checked={p.autosave}
            onChange={(autosave) => p.set({ autosave })}
          />
        </section>
      </div>
    </Dialog>
  );
}
