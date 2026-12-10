import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import {
  deleteConfirm,
  DELETE_FOREVER_CONFIRM,
  INBOX_PAGE_SIZE,
  MAILBOX_UNAVAILABLE_MESSAGE,
  plural,
  type BundleDto,
  type DocumentDto,
  type MailActionResult,
  type MailRef,
  type TrayEmail,
} from '@manila/shared';
import { api } from '../api.ts';
import { useSession } from '../auth.tsx';
import { AddDocumentDialog } from '../components/AddDocumentDialog.tsx';
import { AttachWaitingReceiptDialog } from '../components/AttachWaitingReceiptDialog.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { EmailList } from '../components/inbox/EmailList.tsx';
import { EmailView, type FileRequest } from '../components/inbox/EmailView.tsx';
import { FolderList, FolderSelect, orderFolders } from '../components/inbox/FolderList.tsx';
import { ForwardDialog } from '../components/inbox/ForwardDialog.tsx';
import { InboxSettings } from '../components/inbox/InboxSettings.tsx';
import { MailboxProblem } from '../components/inbox/MailboxProblem.tsx';
import { MoveDialog } from '../components/inbox/MoveDialog.tsx';
import { ReceiptsWaiting } from '../components/ReceiptsWaiting.tsx';
import {
  hasUnfiledAttachments,
  isMailboxDown,
  refKey,
  refreshTray,
  useChangeLabel,
  useEmails,
  useFolders,
  useInboxStatus,
} from '../inbox.ts';
import { useReceiptsWaiting } from '../openBills.ts';
import { useDebouncedValue } from '../useDebouncedValue.ts';
import { usePageTitle } from '../usePageTitle.ts';
import { usePhoneLayout } from '../usePhoneLayout.ts';

/** How long typing must pause before the mailbox is asked. */
const TYPING_PAUSE_MS = 250;

type Dialog =
  | { kind: 'move'; refs: MailRef[]; from: string; unfinished: number }
  | { kind: 'delete'; refs: MailRef[]; forever: boolean }
  | { kind: 'forward'; email: { ref: MailRef; subject: string } }
  | { kind: 'settings' }
  | { kind: 'attachWaiting'; receipt: DocumentDto; mailRef?: MailRef }
  | { kind: 'file'; request: FileRequest }
  | null;

const sameRef = (a: MailRef, b: MailRef) => refKey(a) === refKey(b);

/** The Inbox tray (spec 6): the shared mailbox, live. The server decides everything; this shows its answers and its words. */
export function Inbox() {
  usePageTitle('Inbox');
  const { user } = useSession();
  const client = useQueryClient();
  const phone = usePhoneLayout();
  const isAdmin = user?.role === 'admin';

  const status = useInboxStatus();
  const mailboxOk = status.data?.state === 'ok';
  const folders = useFolders(mailboxOk);
  const [chosen, setChosen] = useState<string | null>(null);
  const folderList = folders.data ?? [];
  // Until a folder is chosen: the Inbox, else the first folder.
  const folder = chosen ?? orderFolders(folderList)[0]?.path ?? null;
  const current = folderList.find((f) => f.path === folder);

  const [text, setText] = useState('');
  const search = useDebouncedValue(text.trim(), TYPING_PAUSE_MS);
  const [page, setPage] = useState(1);
  const emails = useEmails({ folder: mailboxOk ? folder : null, page, search });
  const shown = useMemo(() => emails.data?.emails ?? [], [emails.data]);

  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<MailRef | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const changeLabel = useChangeLabel();
  const waiting = useReceiptsWaiting(true).data?.receipts ?? [];

  // A different folder, page or search is a different list: nothing stays ticked from the last one.
  useEffect(() => setTicked(new Set()), [folder, page, search]);
  // Only emails on the page stay ticked.
  useEffect(() => {
    if (emails.isPlaceholderData) return;
    const here = new Set(shown.map((e) => refKey(e.ref)));
    setTicked((now) => (Array.from(now).every((k) => here.has(k)) ? now : new Set(Array.from(now).filter((k) => here.has(k)))));
  }, [shown, emails.isPlaceholderData]);

  const down = [status.error, folders.error, emails.error].some(isMailboxDown);
  const retry = () => void refreshTray(client);
  const retrying = status.isFetching || folders.isFetching || emails.isFetching;
  const choose = (path: string) => {
    setChosen(path);
    setPage(1);
    setOpened(null);
  };

  const junk = shown.filter((e) => e.label === 'junk');
  const tickedEmails = shown.filter((e) => ticked.has(refKey(e.ref)));
  const refsOfTicked = tickedEmails.map((e) => e.ref);
  const inDeletedItems = current?.special === 'trash';
  const startDelete = (refs: MailRef[]) => setDialog({ kind: 'delete', refs, forever: inDeletedItems });
  const total = emails.data?.total ?? 0;
  const pageSize = emails.data?.pageSize ?? INBOX_PAGE_SIZE;
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);

  const afterAction = (refs: MailRef[]) => {
    setTicked(new Set());
    setOpened((now) => (now && refs.some((r) => sameRef(r, now)) ? null : now));
  };
  const filed = async (bundle: BundleDto, mailRef: MailRef | undefined) => {
    setDialog(null);
    setNotice(`Filed in the ${bundle.vendorName} folder for ${bundle.year}.`);
    // The receipt from an email is now attached, so the email can move. If it cannot yet, the owed move stays and is retried.
    if (mailRef) await api.post('/api/inbox/move-now', { ref: mailRef }).catch(() => undefined);
    await refreshTray(client);
  };

  // The email on the phone is its own view.
  const showList = !(phone && opened);

  const header = (
    <div className="page-head">
      <h1>Inbox</h1>
      {isAdmin && mailboxOk && (
        <button type="button" className="button button--light page-head__action" onClick={() => setDialog({ kind: 'settings' })}>
          Inbox settings
        </button>
      )}
    </div>
  );

  if (status.isError || (status.data && !mailboxOk) || down) {
    const notSetUp = status.data?.state === 'not_set_up';
    const message = notSetUp
      ? (status.data?.message ?? MAILBOX_UNAVAILABLE_MESSAGE)
      : down || status.data
        ? MAILBOX_UNAVAILABLE_MESSAGE
        : status.error!.message;
    return (
      <>
        {header}
        <MailboxProblem message={message} onRetry={notSetUp ? undefined : retry} busy={retrying} />
      </>
    );
  }
  if (!status.data) {
    return (
      <>
        {header}
        <p role="status">Loading the mailbox…</p>
      </>
    );
  }

  return (
    <>
      {header}
      {status.data.address && <p className="muted">{status.data.address}</p>}
      {notice && (
        <p role="status" className="message message--ok">
          {notice}
        </p>
      )}
      {changeLabel.error && (
        <p role="alert" className="message message--error">
          {changeLabel.error.message}
        </p>
      )}
      {waiting.length > 0 && (
        <ReceiptsWaiting receipts={waiting} onAttach={(receipt) => setDialog({ kind: 'attachWaiting', receipt })} onSaved={setNotice} />
      )}

      <div className="mail-tray" data-phone={phone}>
        {phone
          ? showList && folderList.length > 0 && <FolderSelect folders={folderList} current={folder} onChoose={choose} />
          : folderList.length > 0 && <FolderList folders={folderList} current={folder} onChoose={choose} />}

        {showList && (
          <div className="mail-pane">
            <label className="field">
              <span>Find an email by sender or subject</span>
              <input
                type="search"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setPage(1);
                }}
                autoComplete="off"
                enterKeyHint="search"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </label>
            {emails.isError && (
              <p role="alert" className="message message--error">
                {emails.error.message}
              </p>
            )}
            {!emails.data && !emails.isError && <p role="status">Loading the emails…</p>}
            {emails.data && (
              <>
                <div className="mail-tools">
                  {junk.length > 0 && (
                    <button
                      type="button"
                      className="button button--light"
                      onClick={() => setTicked(new Set(junk.map((e) => refKey(e.ref))))}
                    >
                      Select all Likely junk
                    </button>
                  )}
                  {refsOfTicked.length > 0 && (
                    <div role="group" aria-label="Ticked emails" className="mail-tools__ticked">
                      <span role="status">{plural(refsOfTicked.length, 'email')} ticked</span>
                      <button
                        type="button"
                        className="button button--light"
                        onClick={() =>
                          setDialog({
                            kind: 'move',
                            refs: refsOfTicked,
                            from: folder!,
                            unfinished: tickedEmails.filter(hasUnfiledAttachments).length,
                          })
                        }
                      >
                        Move
                      </button>
                      <button type="button" className="button button--light" onClick={() => startDelete(refsOfTicked)}>
                        Delete
                      </button>
                    </div>
                  )}
                </div>
                {shown.length === 0 ? (
                  <p className="card">{search ? 'No emails match.' : 'There are no emails in this folder.'}</p>
                ) : (
                  <EmailList
                    emails={shown}
                    ticked={ticked}
                    openKey={opened ? refKey(opened) : null}
                    onTick={(e: TrayEmail, on) =>
                      setTicked((now) => {
                        const next = new Set(now);
                        if (on) next.add(refKey(e.ref));
                        else next.delete(refKey(e.ref));
                        return next;
                      })
                    }
                    onOpen={(e) => setOpened(e.ref)}
                    onLabel={(e, label) => changeLabel.mutate({ ref: e.ref, label })}
                  />
                )}
                {total > 0 && (
                  <div className="mail-pages">
                    <p className="muted" role="status">
                      {first}–{last} of {total}
                    </p>
                    <button type="button" className="button button--light" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                      Newer
                    </button>
                    <button type="button" className="button button--light" disabled={last >= total} onClick={() => setPage((p) => p + 1)}>
                      Older
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {opened ? (
          <EmailView
            key={refKey(opened)}
            mailRef={opened}
            onBack={phone ? () => setOpened(null) : undefined}
            onForward={(e) => setDialog({ kind: 'forward', email: { ref: e.ref, subject: e.subject } })}
            onMove={(e) => setDialog({ kind: 'move', refs: [e.ref], from: e.ref.folder, unfinished: hasUnfiledAttachments(e) ? 1 : 0 })}
            onDelete={(e) => setDialog({ kind: 'delete', refs: [e.ref], forever: e.ref.folder === current?.path && inDeletedItems })}
            onFile={(request) => setDialog({ kind: 'file', request })}
          />
        ) : (
          !phone && <p className="muted mail-view mail-view--empty">Choose an email to read it.</p>
        )}
      </div>

      {dialog?.kind === 'move' && (
        <MoveDialog
          refs={dialog.refs}
          folders={folderList}
          from={dialog.from}
          unfinished={dialog.unfinished}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setNotice(message);
            afterAction(dialog.refs);
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={dialog.forever ? 'Delete forever' : dialog.refs.length === 1 ? 'Delete email' : 'Delete emails'}
          message={dialog.forever ? DELETE_FOREVER_CONFIRM : deleteConfirm(dialog.refs.length)}
          confirmLabel={dialog.forever ? 'Delete forever' : 'Delete'}
          onConfirm={async () => {
            const result = await api.post<MailActionResult>('/api/inbox/delete', { refs: dialog.refs, permanently: dialog.forever });
            const notDone =
              result.notDone > 0 ? ` ${plural(result.notDone, 'email')} ${result.notDone === 1 ? 'was' : 'were'} not deleted.` : '';
            setNotice(`${plural(result.done, 'email')} deleted.${notDone}`);
            afterAction(dialog.refs);
            await refreshTray(client);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'forward' && <ForwardDialog email={dialog.email} onClose={() => setDialog(null)} onSent={setNotice} />}
      {dialog?.kind === 'settings' && <InboxSettings folders={folderList} onClose={() => setDialog(null)} onSaved={setNotice} />}
      {dialog?.kind === 'file' && (
        <AddDocumentDialog
          initial={dialog.request.attach ? { type: 'receipt' } : {}}
          from={{ kind: 'email', ref: dialog.request.email.ref, part: dialog.request.part, fileName: dialog.request.fileName }}
          // An attached receipt goes straight on to the attach window, which says the rest.
          onAdded={dialog.request.attach ? undefined : setNotice}
          onSaved={(document) => {
            if (dialog.request.attach && document.type === 'receipt') {
              setDialog({ kind: 'attachWaiting', receipt: document, mailRef: dialog.request.email.ref });
            }
          }}
          // The window closes itself after a save, even when the attach window has just taken its place.
          onClose={() => {
            setDialog((now) => (now?.kind === 'file' ? null : now));
            void refreshTray(client);
          }}
        />
      )}
      {dialog?.kind === 'attachWaiting' && (
        <AttachWaitingReceiptDialog
          receipt={dialog.receipt}
          waiting={waiting}
          onClose={() => {
            setDialog(null);
            void refreshTray(client);
          }}
          onFiled={(bundle) => void filed(bundle, dialog.mailRef)}
        />
      )}
    </>
  );
}
