import { expect, test } from 'claude-code/testing'

import { pictureDrawing } from './register'

test('the phone pane offers its buttons on the desktop and the terminal', async ($, on) => {
  on('ui.render', ($, e) => { const { Box } = $.ui.resolve(e) as any; return <Box /> })
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ plugin: 'manila-phone', surface, component: 'Pane', props: {}, requestId: 'manila-phone' } as any)
    expect(await ui.find({ key: 'open-bills' })).toBeDefined()
    expect(await ui.find({ key: 'start' })).toBeDefined()
    await ui.unmount()
  }
})

test('the drawing stays under the 131072 character limit for a 90 KB picture', async () => {
  const base64 = 'A'.repeat(120_000)
  expect(pictureDrawing(base64).length).toBeLessThan(131072)
})
