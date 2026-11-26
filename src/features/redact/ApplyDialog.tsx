import { useState } from 'react';
import { Checkbox, Dialog, Field, Segmented } from '../app';
import { DPI, type ApplyOptions } from './apply';

// remembered for the session
let last: ApplyOptions = { color: 'black', metadata: false };

export function ApplyDialog(props: { marks: number; pages: number[]; close: (o?: ApplyOptions) => void }) {
  const [color, setColor] = useState(last.color);
  const [metadata, setMetadata] = useState(last.metadata);
  const n = props.pages.length;
  const list = props.pages.length <= 8 ? props.pages.map((i) => i + 1).join(', ') : `${props.pages.slice(0, 7).map((i) => i + 1).join(', ')} and ${n - 7} more`;

  return (
    <Dialog
      title="Apply redactions"
      onClose={() => props.close()}
      onSubmit={() => {
        last = { color, metadata };
        props.close(last);
      }}
      submitLabel="Apply redactions"
      danger
      width={480}
    >
      <p className="dialog-text">
        {props.marks} marked {props.marks === 1 ? 'area' : 'areas'} on {n === 1 ? 'page' : 'pages'} {list} will be removed from the file for good.
      </p>
      <p className="dialog-text">
        {n === 1 ? 'That page is' : 'Those pages are'} turned into {n === 1 ? 'a picture' : 'pictures'} ({DPI} dpi) with the marks filled in: the
        hidden content is gone, not just covered, and the rest of the text on {n === 1 ? 'that page' : 'those pages'} can no longer be selected or
        searched. Other pages are not changed. You can still undo this until you save.
      </p>
      <div className="group">
        <Field label="Fill marks with">
          <Segmented
            label="Fill colour"
            value={color}
            onChange={setColor}
            options={[
              { value: 'black', label: 'Black' },
              { value: 'white', label: 'White' },
            ]}
          />
        </Field>
        <Checkbox
          checked={metadata}
          onChange={setMetadata}
          label="Also remove document metadata"
          hint="Title, author, subject, keywords and the program that made the file."
        />
      </div>
    </Dialog>
  );
}
