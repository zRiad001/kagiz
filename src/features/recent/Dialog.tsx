import { Button, Dialog, openDialog } from '../app';
import { useStore } from '../../store';
import { RecentList } from './RecentList';
import { useRecent } from './recentStore';

function RecentDialog({ close }: { close: () => void }) {
  const list = useRecent((s) => s.list);
  return (
    <Dialog
      title="Open recent"
      onClose={close}
      onSubmit={
        list.length
          ? undefined
          : () => {
              close();
              void useStore.getState().openPicker('replace');
            }
      }
      submitLabel="Open a file"
      width={520}
      footerStart={
        list.length > 0 ? (
          <Button variant="quiet" onClick={() => useRecent.getState().clear()}>
            Clear list
          </Button>
        ) : undefined
      }
    >
      {list.length ? (
        <div className="recent-dialog-list">
          <RecentList onPick={close} />
        </div>
      ) : (
        <p className="recent-empty">Files you open will be listed here, so you can get back to them in one click.</p>
      )}
    </Dialog>
  );
}

export const showRecent = () => void openDialog<void>((close) => <RecentDialog close={() => close()} />);
