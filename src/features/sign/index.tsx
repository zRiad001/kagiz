// Fill and sign: a visual signature (drawn, typed or from a photo) placed as an image
// annotation, and quick marks placed by a click (tick, cross, dot, today's date).
// The dialog, the signature code and the mark artwork load on first use.
import { CalendarDays, Check, Dot, Signature, X } from 'lucide-react';
import type { Command, Feature } from '../api';
import { beginPlacing, bindStore, type Placing } from '../../annot';
import { useStore } from '../../store';

bindStore(useStore);

const MARKS: { mark: NonNullable<Placing['mark']>; title: string; description: string; icon: Command['icon']; label: string }[] = [
  { mark: 'tick', title: 'Add tick mark', description: 'Click a box or line to tick it; the tick takes the size of the text next to it', icon: Check, label: 'Tick' },
  { mark: 'cross', title: 'Add cross mark', description: 'Click a box to cross it', icon: X, label: 'Cross' },
  { mark: 'dot', title: 'Add dot', description: 'Click a box or circle to fill it with a dot', icon: Dot, label: 'Dot' },
  { mark: 'date', title: "Add today's date", description: "Click where today's date goes; it takes the size of the text next to it", icon: CalendarDays, label: 'Date' },
];

const feature: Feature = {
  id: 'sign',
  commands: [
    {
      id: 'sign.open',
      title: 'Sign',
      description: 'Draw, type or pick a picture of your signature or initials and place it',
      group: 'sign',
      icon: Signature,
      shortcut: 'Ctrl+Shift+G',
      keywords: 'signature initials autograph fill and sign handwriting',
      run: async () => (await import('./run')).sign(),
    },
    ...MARKS.map(
      (m): Command => ({
        id: `sign.${m.mark}`,
        title: m.title,
        description: m.description,
        group: 'sign',
        icon: m.icon,
        keywords: 'fill and sign form mark checkbox check',
        run: async () => {
          if (m.mark === 'date') {
            beginPlacing({ label: m.label, mark: 'date', size: [64, 14], repeat: true, source: 'mark' });
            return;
          }
          const { MARK_ART } = await import('../stamps/art');
          beginPlacing({ art: MARK_ART[m.mark as 'tick' | 'cross' | 'dot'], label: m.label, mark: m.mark, size: [20, 20], repeat: true, source: 'mark' });
        },
      }),
    ),
  ],
};

export default feature;
