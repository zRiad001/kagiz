import { Dialog, openDialog } from '../app';
import { openDefaultAppsSettings } from '../../platform';
import './default-app.css';

function DefaultAppDialog({ close }: { close: (go?: boolean) => void }) {
  return (
    <Dialog title="Make Kagiz the default PDF app" onClose={() => close()} onSubmit={() => close(true)} submitLabel="Open Windows settings" width={470}>
      <p className="dialog-text">Windows does not let an app change this on its own, so you confirm it in Windows settings. It takes two steps.</p>
      <ol className="default-steps">
        <li>
          <span className="default-n">1</span>
          <span>
            In the settings page that opens, type <strong>.pdf</strong> in the search box under &ldquo;Set a default for a file type&rdquo;.
          </span>
        </li>
        <li>
          <span className="default-n">2</span>
          <span>
            Click the app shown for .pdf files and choose <strong>Kagiz</strong>.
          </span>
        </li>
      </ol>
    </Dialog>
  );
}

export async function setDefaultApp() {
  const go = await openDialog<boolean>((close) => <DefaultAppDialog close={close} />);
  if (go) openDefaultAppsSettings();
}
