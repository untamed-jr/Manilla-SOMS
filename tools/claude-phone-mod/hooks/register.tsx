import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { PhoneView } from '../types'

const PANE = 'manila-phone'
const view = atom({ plugin: 'manila-phone', key: 'view' } as const, {
  steps: [],
  image: null,
  note: 'Press Start to open the Manila demo in a phone-sized view.',
  isBusy: false,
} as PhoneView)

const STEPS: { step: string; label: string }[] = [
  { step: 'open-bills', label: 'Open Bills' },
  { step: 'add-document', label: 'Add document' },
  { step: 'scan', label: 'Scan with camera' },
  { step: 'sample-page', label: 'Use a sample page' },
]

/** The picture goes inside a drawing of at most 131072 characters; the helper script keeps the file under 90 KB. */
export const pictureDrawing = (base64: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 390 800" width="390" height="800"><image href="data:image/jpeg;base64,${base64}" width="390" height="800"/></svg>`

async function show($: any, steps: string[]) {
  await update($, view, v => ({ ...v, steps, isBusy: true, note: 'Taking the picture...' }))
  const out = '/tmp/manila-phone.jpg'
  const env: Record<string, string> = {}
  if (await $.fs.exists('/opt/pw-browsers/chromium')) env.PHONE_BROWSER_PATH = '/opt/pw-browsers/chromium'
  const ran = await $.process.run(['node', 'scripts/phone-shot.mjs', out, ...steps], { env, timeoutMs: 120000 })
  if (ran.exitCode !== 0) {
    const why = (ran.stderr || 'unknown problem').split('\n')[0]
    await update($, view, v => ({ ...v, isBusy: false, note: `The picture could not be taken: ${why}` }))
    return
  }
  const { base64 } = await $.fs.read(out, { as: 'bytes' })
  await update($, view, v => ({ ...v, image: base64, isBusy: false, note: 'Signed in as filer (demo).' }))
}


export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'phone', description: 'Show the Manila demo in a phone-sized pane' })
    return next(e)
  })

  on('command.run', { command: 'phone' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: 'Manila on a phone' })
    void show($, [])
    if (!opened?.isPlaced) return { text: 'No pane could be drawn here (this screen has no place for panes). Ask Claude to send the picture in the chat instead.' }
    return { text: 'Phone pane opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Svg } = $.ui.resolve(e) as any
    const v = await read($, view)
    return (
      <Box flexDirection="column">
        <Text dimColor>{v.note}</Text>
        {v.image && e.surface !== 'terminal' && (
          <Svg source={pictureDrawing(v.image)} alt="The Manila demo on a phone screen" />
        )}
        {v.image && e.surface === 'terminal' && <Text dimColor>The picture needs the Claude app, not the terminal.</Text>}
        <Box flexDirection="row">
          <Button key="start" label="Start over" onPress={() => void show($, [])} />
          {STEPS.map(s => (
            <Button key={s.step} label={s.label} onPress={() => void show($, [...v.steps, s.step])} />
          ))}
        </Box>
      </Box>
    )
  })
}
