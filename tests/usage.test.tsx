import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

// The shape get_usage answered with in the desktop app, figures as on the app's own card.
const GET_USAGE = {
  plan: {
    status: 'ok',
    plan: 'Pro',
    windows: [
      { label: '5-hour limit', percentUsed: 53, resetsAt: '2026-12-22T09:30:00.000Z', resetsIn: '5m' },
      { label: 'Weekly · all models', percentUsed: 68, resetsAt: '2026-12-24T07:00:00.000Z', resetsIn: '1d 21h' },
    ],
    extraUsage: { enabled: true, percentUsed: 97, spent: '24.41', monthlyLimit: '25.00', currency: 'EUR' },
  },
  context: { session: 'self', status: 'ok', tokensUsed: 358710, contextWindow: 1000000, percentUsed: 36, autoCompactsAtPercent: 97 },
}

const MODE = { plugin: 'usage', component: 'SessionMode', requestId: 'mode', props: { modes: [] }, surface: 'desktop' } as const
const CARD = { plugin: 'usage', component: 'Pane', requestId: 'usage-card', props: {}, surface: 'desktop' } as const

async function settle() {
  const { setTimeout: wait } = globalThis as unknown as { setTimeout: (fn: () => void, ms: number) => unknown }
  await new Promise<void>(resolve => wait(resolve, 100))
}

const opened: { placement?: string }[] = []
const toasts: string[] = []

function world(on: On, answer: unknown) {
  on('tool.call', (_, e) => ((e.tool as string) === 'mcp__ccd_session_mgmt__get_usage' ? ({ result: JSON.stringify(answer) } as never) : ({ deny: 'no' } as never)))
  on('command.register', () => ({ value: { command: 'plan-usage' } }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.parse('2026-12-22T09:25:00.000Z') }))
  on('ui.open', (_, e) => {
    opened.push(e as unknown as { placement?: string })
    return { value: { isPlaced: true } } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as unknown as { text: string }).text))
    return { value: undefined } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

test('the model row shows the 5-hour figure and opens the card', async ($, on) => {
  world(on, GET_USAGE)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settle()
  const row = await $.ui.mount(MODE)
  expect(await row.find({ type: 'Button' })).toBeTruthy()
  // The ring alone is the button, filled and coloured to the fullest limit (weekly, 68%: blue).
  expect((await row.find({ type: 'Button' }))?.props.label).toBe('◕')
  const ring = (await row.findAll({ type: 'Text' })).find(h => h.props.color === '#3d8bfd')
  expect(ring).toBeTruthy()
  expect(await row.find({ type: 'Text', text: '◕' })).toBeTruthy()
  await row.press({ key: 'usage' })
  // A title and four rows, each glued; labels in monospace letters; reset times are local, so only their shape is checked.
  const rows = (toasts.at(-1) ?? '').split(' ')
  expect(rows[0]).toMatch(/^Claude\u00a0Pro\u00a0+$/)
  expect(rows.slice(1, 4)).toEqual([
    '𝟻𝚑𝚘𝚞𝚛𝚜\u00a0▰▰▰▰▰▰▰▰▱▱▱▱▱▱▱▱\u00a053%',
    '𝚆𝚎𝚎𝚔𝚕𝚢\u00a0▰▰▰▰▰▰▰▰▰▰▰▱▱▱▱▱\u00a068%',
    '𝙲𝚛𝚎𝚍𝚒𝚝\u00a0▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰\u00a097%',
  ])
  expect(rows[4]).toMatch(/^Resets:\u00a05\u2011hour\u00a0\d\d:\d\d\u00a0·\u00a0Weekly\u00a0\w{3}\u00a0\d\d:\d\d$/)
  await row.unmount()
  const card = await $.ui.mount(CARD as never)
  for (const text of ['5-hour limit', 'Weekly · all models', 'Usage credits', '€24.41 / €25.00 spent', '97%', '359k of 1.0M tokens · auto-compacts at 97%', 'in 1d 21h']) {
    expect(await card.find({ type: 'Text', text })).toBeTruthy()
  }
  expect(await card.find({ type: 'Link' })).toBeTruthy()
  await card.unmount()
})

test('an API-key sign-in says plan limits do not apply', async ($, on) => {
  world(on, { plan: { status: 'not_applicable' }, context: { status: 'ok', tokensUsed: 1000, contextWindow: 200000, percentUsed: 1 } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settle()
  const row = await $.ui.mount(MODE)
  expect(await row.find({ type: 'Text', text: '🞅' })).toBeTruthy()
  await row.unmount()
  const card = await $.ui.mount(CARD as never)
  expect(await card.find({ type: 'Text', text: /do not apply/ })).toBeTruthy()
  await card.unmount()
})

const UNAVAILABLE = { plan: { status: 'unavailable', note: 'Plan limits apply, but the numbers could not be read just now.' }, context: { status: 'ok', tokensUsed: 1, contextWindow: 2, percentUsed: 1 } }

test('a failed reading keeps the last good figures, marked with their time', async ($, on) => {
  let answer: unknown = GET_USAGE
  on('tool.call', () => ({ result: JSON.stringify(answer) }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits: [] } }) as never)
  on('command.register', () => ({ value: { command: 'plan-usage' } }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.parse('2026-12-22T09:25:00.000Z') }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as unknown as { text: string }).text))
    return { value: undefined } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settle()
  answer = UNAVAILABLE
  const row = await $.ui.mount(MODE)
  await row.press({ key: 'usage' })
  expect(toasts.at(-1)).toMatch(/^Claude\u00a0Pro\u00a0\(as\u00a0of\u00a0\d\d:\d\d\)/)
  expect(toasts.at(-1)).toMatch(/𝚆𝚎𝚎𝚔𝚕𝚢\u00a0▰▰▰▰▰▰▰▰▰▰▰▱▱▱▱▱\u00a068%/)
  // The ring still shows the last good figure.
  expect(await row.find({ type: 'Text', text: '◕' })).toBeTruthy()
  await row.unmount()
})

test('when the app cannot read the plan, the limits of the last reply stand in', async ($, on) => {
  on('tool.call', () => ({ result: JSON.stringify(UNAVAILABLE) }) as never)
  on('session.usage', () => ({
    value: { startedAt: 0, context: { percent: 40 }, rateLimits: [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-12-22T14:30:00.000Z' }, { kind: 'seven_day', percentUsed: 70 }] },
  }) as never)
  on('command.register', () => ({ value: { command: 'plan-usage' } }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.now', () => ({ value: Date.parse('2026-12-22T09:25:00.000Z') }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as unknown as { text: string }).text))
    return { value: undefined } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settle()
  const row = await $.ui.mount(MODE)
  await row.press({ key: 'usage' })
  expect(toasts.at(-1)).toMatch(/𝟻𝚑𝚘𝚞𝚛𝚜\u00a0▰▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱\u00a012%/)
  expect(toasts.at(-1)).toMatch(/𝚆𝚎𝚎𝚔𝚕𝚢\u00a0▰▰▰▰▰▰▰▰▰▰▰▱▱▱▱▱\u00a070%/)
  expect(toasts.at(-1)).not.toMatch(/unavailable/)
  await row.unmount()
})

test('a click asks the app again when it cannot read the plan at first', async ($, on) => {
  const NEWER = { ...GET_USAGE, plan: { ...GET_USAGE.plan, windows: [{ ...GET_USAGE.plan.windows[0], percentUsed: 81 }, GET_USAGE.plan.windows[1]] } }
  let answers: unknown[] = [GET_USAGE]
  let calls = 0
  on('tool.call', () => {
    calls++
    return { result: JSON.stringify(answers.length > 1 ? answers.shift() : answers[0]) } as never
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: {}, rateLimits: [] } }) as never)
  on('command.register', () => ({ value: { command: 'plan-usage' } }))
  on('clock.every', () => ({ deny: 'not in this test' }) as never)
  on('clock.after', () => ({ deny: 'not in this test' }) as never)
  on('clock.sleep', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.parse('2026-12-22T09:25:00.000Z') }))
  on('ui.toast', (_, e) => {
    toasts.push(String((e as unknown as { text: string }).text))
    return { value: undefined } as never
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settle()
  answers = [UNAVAILABLE, NEWER]
  calls = 0
  const row = await $.ui.mount(MODE)
  await row.press({ key: 'usage' })
  expect(calls).toBe(2)
  expect(toasts.at(-1)).toMatch(/𝟻𝚑𝚘𝚞𝚛𝚜\u00a0▰▰▰▰▰▰▰▰▰▰▰▰▰▱▱▱\u00a081%/)
  expect(toasts.at(-1)).not.toMatch(/as\u00a0of/)
  await row.unmount()
})
