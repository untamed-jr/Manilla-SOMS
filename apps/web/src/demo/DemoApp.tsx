import { getResponse, http, HttpResponse } from 'msw';
import { useLocation, useNavigate } from 'react-router-dom';
import { App } from '../App.tsx';
import { setFileHref, setScanDemo } from '../config.ts';
import { hasEarlierPageInApp, isStandalone } from '../standalone.ts';
import { buildFakeApi } from '../test/fakeApi.ts';
import { drawSamplePage } from './samplePage.ts';
import { DEMO_PASSWORD, demoOptions, demoReading } from './sample-data.ts';

export const DEMO_BANNER = 'Demo with invented data. Nothing is saved, and files cannot be opened.';
const FILE_PAGE = '/file-unavailable';

/**
 * Answers every /api call from the stand-in server, inside the page. Nothing is sent anywhere, so there is nothing to
 * save: reloading the page starts again from the sample data. Returns a function that puts the real fetch back.
 */
export function installDemoApi(): () => void {
  const realFetch = globalThis.fetch;
  // ?mailbox=down or ?mailbox=not-set-up at the end of the demo's address starts the Inbox tray with the mailbox off, to show
  // its messages. The demo's pages live after a # in the address, so the words are looked for there as well as before it.
  const where = globalThis.location;
  const mailbox =
    new URLSearchParams(where?.search ?? '').get('mailbox') ?? new URLSearchParams((where?.hash ?? '').split('?')[1] ?? '').get('mailbox');
  const fake = buildFakeApi(demoOptions(mailbox === 'down' ? 'unreachable' : mailbox === 'not-set-up' ? 'not_set_up' : 'ok')).handlers;
  const handlers = [
    http.post('/api/reader/read', async ({ request }) => {
      const form = await request.formData();
      const file = form.get('file');
      const meta = JSON.parse(String(form.get('meta') ?? '{}')) as { source?: string };
      return HttpResponse.json(demoReading(file !== null && typeof file !== 'string' ? file.name : '', meta.source));
    }),
    ...fake,
  ];
  setFileHref(() => `#${FILE_PAGE}`);
  setScanDemo({ offered: true, samplePage: drawSamplePage });
  globalThis.fetch = async (input, init) => {
    const request = new Request(new URL(input instanceof Request ? input.url : String(input), document.baseURI), init);
    const response = await getResponse(handlers, request);
    return (
      response ?? Response.json({ error: { code: 'NOT_FOUND', message: 'This is not part of the demo.', details: null } }, { status: 404 })
    );
  };
  return () => {
    globalThis.fetch = realFetch;
    setScanDemo({ offered: false, samplePage: null });
  };
}

function FileUnavailable() {
  const navigate = useNavigate();
  // In the full-screen iPhone app a file opens in the same window, and this page has no top bar, so it has its own Back.
  const inApp = isStandalone();
  return (
    <main className="main">
      <h1>Files cannot be opened in the demo</h1>
      <p>The demo has invented data only, so there are no real files to show.{inApp ? '' : ' You can close this tab.'}</p>
      {inApp && (
        <button type="button" className="button" onClick={() => (hasEarlierPageInApp() ? navigate(-1) : navigate('/', { replace: true }))}>
          Back
        </button>
      )}
    </main>
  );
}

/** The real screens, with the demo banner on every page and the demo sign-in hint on the sign-in page. */
export function DemoApp() {
  const { pathname } = useLocation();
  return (
    <>
      <p role="note" className="demo-banner">
        {DEMO_BANNER}
      </p>
      {pathname === FILE_PAGE ? (
        <FileUnavailable />
      ) : (
        <>
          {pathname === '/login' && (
            <div className="demo-hint">
              <p>
                Three people to try: <strong>admin</strong>, <strong>filer</strong> or <strong>viewer</strong>. The password for all three
                is <strong className="mono">{DEMO_PASSWORD}</strong>.
              </p>
              <p>
                To see the "Which vendor?" question, bundle a bill with a receipt, or file a new document, and type Brightwatr as the
                vendor.
              </p>
              <p>On a computer, try Add document, then Scan with camera and Use a sample page.</p>
              <p>
                To see Manila read a document, choose any PDF in Add document. A file with "two" in its name is offered a split into two
                documents.
              </p>
            </div>
          )}
          <App />
        </>
      )}
    </>
  );
}
