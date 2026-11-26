import { useEffect, useState } from 'react';
import { Dialog, openDialog } from '../app';
import { appInfo, type AppInfo } from '../../platform';
import './about.css';

const ENGINES: { name: string; use: string; licence: string }[] = [
  { name: 'pdf.js', use: 'Shows the pages and finds text', licence: 'Apache License 2.0' },
  { name: 'pdf-lib', use: 'Writes and changes PDF files', licence: 'MIT License' },
  { name: 'Tesseract', use: 'Recognises text in scanned pages', licence: 'Apache License 2.0' },
  { name: 'Electron and Chromium', use: 'The desktop window and printing', licence: 'MIT and BSD licences' },
  { name: 'IBM Plex Sans', use: 'The typeface of the interface', licence: 'SIL Open Font License 1.1' },
];

function AboutDialog({ close }: { close: () => void }) {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void appInfo().then(setInfo);
  }, []);
  return (
    <Dialog title="About Kagiz" onClose={close} width={500}>
      <div className="about-head">
        <div className="about-name">Kagiz</div>
        <div className="about-version">{info ? (info.chrome ? `Version ${info.version}` : info.version) : ' '}</div>
        <p className="about-line">A PDF editor for reading, marking up, organising and converting documents.</p>
      </div>
      <div className="group">
        <div className="group-title">Built on open-source engines</div>
        <ul className="about-engines">
          {ENGINES.map((e) => (
            <li key={e.name}>
              <span className="about-engine">{e.name}</span>
              <span className="about-use">{e.use}</span>
              <span className="about-licence">{e.licence}</span>
            </li>
          ))}
        </ul>
        <p className="about-fine">Each engine remains the property of its authors and is used under the licence shown.</p>
      </div>
      {info?.chrome && (
        <p className="about-fine">
          Electron {info.electron}, Chromium {info.chrome}
        </p>
      )}
    </Dialog>
  );
}

export const showAbout = () => void openDialog<void>((close) => <AboutDialog close={() => close()} />);
