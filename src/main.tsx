import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import './styles.css';
import { App } from './App';
import { desktop } from './desktop';
import { allCommands, loadFeatures } from './features/api';
import { useStore } from './store';
import { installTextSelection } from './ui/textSelection';

installTextSelection();
loadFeatures();
// testing handle: lets scripts list and run commands
Object.assign((window as unknown as { kagiz: object }).kagiz, { commands: allCommands });
createRoot(document.getElementById('root')!).render(<App />);

if (desktop) {
  // Desktop app: open the file the window was launched with, and any file sent to it later.
  const store = useStore.getState();
  void desktop.initial().then((doc) => doc && store.openDocs([doc], 'replace'));
  desktop.onOpen((doc) => void useStore.getState().openDocs([doc], 'replace'));
  useStore.subscribe((s, prev) => {
    if (s.pages.length > 0 !== prev.pages.length > 0) desktop!.setHasDoc(s.pages.length > 0);
  });
}

// Opening with ?demo loads the sample document straight away (handy for testing).
if (new URLSearchParams(location.search).has('demo')) void useStore.getState().openSample();
