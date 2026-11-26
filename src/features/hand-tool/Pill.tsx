import { Button, state, useStore } from '../app';
import { ViewPill } from './ViewPill';
import { HAND } from './tool';

export function HandPill() {
  const on = useStore((s) => s.tool === HAND && s.mode === 'read' && s.pages.length > 0);
  if (!on) return null;
  return (
    <ViewPill>
      <span>
        <b>Hand tool</b> · drag to move the page
      </span>
      <Button onClick={() => state().setTool('select')} title="Done (Esc)">
        Done
      </Button>
    </ViewPill>
  );
}
