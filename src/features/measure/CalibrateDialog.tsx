import { useEffect, useRef, useState } from 'react';
import { Dialog, Field, TextInput } from '../app';

const parse = (s: string) => {
  const v = Number(s.trim().replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
};

/** Asks for the real length of the line just drawn. Resolves with the number, in `unit`. */
export function CalibrateDialog(props: { pageMm: number; unit: string; close: (v?: number) => void }) {
  const [text, setText] = useState('');
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => body.current?.querySelector('input')?.focus());
    return () => cancelAnimationFrame(id);
  }, []);
  const v = parse(text);
  return (
    <Dialog title="Calibrate scale" onClose={() => props.close()} onSubmit={() => v && props.close(v)} submitLabel="Calibrate scale" submitDisabled={!v} width={420}>
      <div ref={body}>
        <Field label={`Real length (${props.unit})`} hint={`The line you drew is ${props.pageMm.toFixed(1)} mm long on the page. Type how long it is in reality.`}>
          <TextInput value={text} onChange={setText} invalid={!!text.trim() && !v} placeholder="e.g. 2500" />
        </Field>
      </div>
    </Dialog>
  );
}
