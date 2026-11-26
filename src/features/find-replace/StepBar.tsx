import { useEffect } from 'react';
import { X } from 'lucide-react';
import { Button, IconButton, useStore } from '../app';
import { replaceCurrent, replaceRest, skipCurrent, stepWorking, stopSteps, useFr } from './run';
import './find-replace.css';

const clip = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);

/** The floating card of the one-by-one mode: what is found, what it becomes, Replace / Skip. */
export function StepBar() {
  const step = useFr((s) => s.step);
  const pages = useStore((s) => s.pages);
  const busy = useStore((s) => s.busy);

  // the user changed the document some other way (undo, page edits): the list is stale
  useEffect(() => {
    if (step && !stepWorking() && pages !== step.docPages) stopSteps();
  }, [pages, step]);

  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        stopSteps();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [step]);

  if (!step) return null;
  const item = step.items[step.cur];
  if (!item) return null;
  const left = step.items.length - step.cur;
  return (
    <section className="fr-bar" aria-label="Replace one by one">
      <header className="fr-bar-head">
        <span className="fr-bar-title">
          Match {step.replaced + step.cur + 1} of {step.replaced + step.items.length}
          <span className="fr-bar-page"> · page {item.match.pageIndex + 1}</span>
        </span>
        <IconButton icon={X} label="Stop replacing (Esc)" small onClick={stopSteps} />
      </header>
      <p className="fr-bar-change">
        <span className="fr-old">{clip(item.match.found)}</span>
        <span className="fr-arrow" aria-hidden>
          →
        </span>
        <span className={step.replacement ? 'fr-new' : 'fr-new is-empty'}>{step.replacement ? clip(step.replacement) : 'deleted'}</span>
      </p>
      {item.why && <p className="fr-bar-why">This one cannot be changed exactly: {item.why}.</p>}
      <div className="fr-bar-actions">
        <Button variant="primary" onClick={() => void replaceCurrent()} disabled={!!item.why || !!busy} autoFocus>
          Replace
        </Button>
        <Button onClick={skipCurrent} disabled={!!busy}>
          Skip
        </Button>
        <Button variant="quiet" onClick={() => void replaceRest()} disabled={!!busy || left < 2}>
          Replace the rest
        </Button>
      </div>
    </section>
  );
}
