import { atom, read, update } from 'claude-code'
import type { BoxProps, ElementConstructor, EngineInterface, Register, TextProps } from 'claude-code'

import type { UsageSnapshot, UsageWindow } from '../types'

// The usage card of the Claude desktop app, put back on the model row. The figures come from the
// app's own get_usage tool (the same numbers as its card: 5-hour and weekly limits, usage credits,
// this chat's context window), with the engine's own rate-limit reading as a fallback.

const PANE = 'usage-card'
const TITLE = 'Account and usage'
const MANAGE_URL = 'https://claude.ai/settings/usage'
const REFRESH_MS = 60_000
const RETRY_MS = 15_000 // after a failed reading
const CLICK_TRIES = 3 // a click asks the app up to this many times
const RETRY_GAP_MS = 1_000

const EMPTY: UsageSnapshot = { status: 'unavailable', windows: [], at: 0 }
const usageAtom = atom({ plugin: 'usage', key: 'usage' } as const, EMPTY, { shape: 'usage-1' })

// Blue while there is room, orange from 75%, red from 90%: the ring, the bars and the figures alike.
const BAR = { track: '#3a3a3a', fill: '#3d8bfd', warn: '#e08a3c', danger: '#d9675e' }
const tint = (p: number) => (p >= 90 ? BAR.danger : p >= 75 ? BAR.warn : BAR.fill)
// The app's own usage button is a thin blue ring filled to the fullest limit. The model-row slot
// draws text and buttons only (no SVG, no hover card), buttons first and in the row's grey, so the
// ring is a coloured quarter-step glyph inside the button; a click shows the
// figures as a toast (the app seats any pane as a side panel), and /plan-usage opens the full card.
const RING = ['🞅', '◔', '◑', '◕', '◉']
export const ringGlyph = (p: number) => RING[Math.min(4, Math.max(0, Math.round(p / 25)))]!

// ---------- reading ----------

type Json = Record<string, unknown>
const obj = (v: unknown): Json | undefined => (typeof v === 'object' && v !== null ? (v as Json) : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

/** The JSON the tool answered with, wherever the call's result carries it. */
function payload(r: unknown): Json | undefined {
  const o = obj(r)
  if (!o) return undefined
  if (obj(o.plan)) return o
  for (const v of [o.result, o.text, o.content, o.structuredContent]) {
    if (typeof v === 'string') {
      try {
        return payload(JSON.parse(v))
      } catch {
        /* not JSON */
      }
    }
    if (Array.isArray(v)) for (const c of v) { const t = str(obj(c)?.text); if (t) try { return payload(JSON.parse(t)) } catch { /* not JSON */ } }
    const inner = payload(v)
    if (inner) return inner
  }
  return undefined
}

export function parseUsage(p: Json, now: number): UsageSnapshot {
  const plan = obj(p.plan) ?? {}
  const status = str(plan.status)
  const windows: UsageWindow[] = (Array.isArray(plan.windows) ? plan.windows : []).flatMap(w => {
    const o = obj(w)
    const pct = num(o?.percentUsed)
    return o && pct !== undefined ? [{ label: str(o.label) ?? 'Limit', percentUsed: pct, resetsAt: str(o.resetsAt), resetsIn: str(o.resetsIn) }] : []
  })
  const x = obj(plan.extraUsage)
  const credits =
    x && x.enabled !== false && num(x.percentUsed) !== undefined
      ? { percentUsed: num(x.percentUsed)!, spent: str(x.spent) ?? '', monthlyLimit: str(x.monthlyLimit) ?? '', currency: str(x.currency) ?? '' }
      : undefined
  const c = obj(p.context)
  const context =
    c && str(c.status) === 'ok' && num(c.percentUsed) !== undefined
      ? { tokensUsed: num(c.tokensUsed) ?? 0, contextWindow: num(c.contextWindow) ?? 0, percentUsed: num(c.percentUsed)!, autoCompactsAtPercent: num(c.autoCompactsAtPercent) }
      : undefined
  return {
    status: status === 'ok' ? 'ok' : status === 'not_applicable' ? 'none' : 'unavailable',
    plan: str(plan.plan),
    windows,
    credits,
    context,
    note: str(plan.note),
    at: now,
  }
}

const WINDOW_LABEL: Record<string, string> = { five_hour: '5-hour limit', seven_day: 'Weekly limit' }

/** The engine's own reading: the rate-limit windows the last reply reported, and the context fill. */
async function engineReading($: EngineInterface, now: number): Promise<UsageSnapshot> {
  const u = await $.session.usage()
  const windows = u.rateLimits.map(w => ({ label: WINDOW_LABEL[w.kind] ?? w.kind, percentUsed: w.percentUsed, resetsAt: w.resetsAt }))
  const ctx = u.context as unknown as Json
  const pct = num(ctx.percent)
  return {
    status: windows.length ? 'ok' : 'unavailable',
    windows,
    context: pct !== undefined ? { tokensUsed: num(ctx.used) ?? 0, contextWindow: num(ctx.size) ?? 0, percentUsed: pct } : undefined,
    note: windows.length ? undefined : 'no limits reported yet: they arrive with the first reply',
    at: now,
  }
}

// The app's get_usage first (it has the credits and the app's own labels). It often answers
// "could not be read just now" and then succeeds a moment later, so a click asks it a few times.
// When it still cannot, the fresher of two stand-ins is used: the last good card reading, or the
// engine's reading from this chat's last reply (which other chats' use does not move).
let lastReplyAt = 0
let retryPending = false

async function appReading($: EngineInterface, now: number): Promise<UsageSnapshot | undefined> {
  try {
    const p = payload(await $.tool.call({ tool: 'mcp__ccd_session_mgmt__get_usage' } as never))
    return p ? parseUsage(p, now) : undefined
  } catch {
    return undefined /* outside the desktop app */
  }
}

async function readUsage($: EngineInterface, before: UsageSnapshot, tries = 1): Promise<UsageSnapshot> {
  let app: UsageSnapshot | undefined
  for (let i = 0; i < tries; i++) {
    if (i) await $.clock.sleep(RETRY_GAP_MS)
    app = await appReading($, await $.clock.now())
    if (!app || app.status !== 'unavailable') break
  }
  const now = await $.clock.now()
  if (app && app.status !== 'unavailable') return app
  // The last card reading is newer than the last reply: keep it (refresh marks it with its time).
  if (before.status === 'ok' && before.at >= lastReplyAt) return { ...EMPTY, note: app?.note, at: now }
  try {
    const eng = await engineReading($, now)
    if (eng.status === 'ok') {
      return { ...eng, plan: before.plan, credits: before.credits, context: app?.context ?? eng.context, note: 'from the last reply; the app could not read the plan just now' }
    }
    return app ?? eng
  } catch (err) {
    return app ?? { ...EMPTY, note: err instanceof Error ? err.message : String(err), at: now }
  }
}

// A failed reading never wipes a good one: the last figures stay, marked with their time, and
// the card is asked again shortly rather than at the next minute.
async function refresh($: EngineInterface, tries = 1) {
  const before = await read($, usageAtom)
  const snap = await readUsage($, before, tries)
  const keep = snap.status === 'unavailable' && before.status === 'ok'
  await update($, usageAtom, () => (keep ? { ...before, stale: true, note: snap.note } : snap))
  const fresh = snap.status === 'ok' && !snap.note
  if (!fresh && !retryPending) {
    retryPending = true
    $.clock.after(RETRY_MS, () => {
      retryPending = false
      void refresh($).catch(() => undefined)
    })
  }
}

async function openCard($: EngineInterface) {
  void refresh($).catch(() => undefined)
  return $.ui.open({ id: PANE, title: TITLE, closeOnEscape: true })
}

const SHORT: Record<string, string> = { '5-hour limit': '5-hour', 'Weekly · all models': 'Weekly', 'Weekly limit': 'Weekly' }
const shortTime = (iso: string | undefined, now: number) => {
  if (!iso) return ''
  if (within24h(iso, now)) return hhmm(iso)
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${hhmm(iso)}`
}

const CELLS = 16
const meter = (p: number) => {
  const f = Math.max(0, Math.min(CELLS, Math.round((p * CELLS) / 100)))
  return '▰'.repeat(f) + '▱'.repeat(CELLS - f)
}

// The toast joins lines with spaces, wraps at any space or hyphen, and draws a proportional font.
// So each row is glued (non-breaking spaces and hyphens) and wider than half the toast, a title
// fills the first line after the toast's own "usage:" prefix, and the labels are written in
// Unicode's monospace letters so the bars start in one column, as they would in a terminal.
const NB = '\u00a0'
const glue = (...parts: string[]) => parts.join(' ').replace(/ /g, NB).replace(/-/g, '\u2011')
export function mono(t: string): string {
  return [...t]
    .map(ch => {
      const c = ch.codePointAt(0)!
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d670 + c - 65)
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d68a + c - 97)
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7f6 + c - 48)
      return ch
    })
    .join('')
}
// Six monospace cells each: "5-hour" has a hyphen, the one cell no monospace letter covers.
const LABEL: Record<string, string> = { '5-hour limit': '5hours', 'Weekly · all models': 'Weekly', 'Weekly limit': 'Weekly' }

/** The usage card as a title and four rows, for the toast a click on the ring shows. */
export function usageLines(u: UsageSnapshot, now: number): string {
  if (u.status !== 'ok') return u.status === 'none' ? 'Plan limits do not apply to this sign-in.' : `Usage unavailable${u.note ? `: ${u.note}` : '.'}`
  // The toast's own prefix is the mod's name, "usage:", so the title completes it.
  const title = (u.plan ? `Claude ${u.plan}` : 'Claude plan') + (u.stale && u.at ? ` (as of ${hhmm(new Date(u.at).toISOString())})` : '')
  const rows = [glue(title) + NB.repeat(24)]
  for (const w of u.windows) rows.push(glue(mono(LABEL[w.label] ?? w.label.slice(0, 6)), meter(w.percentUsed), `${Math.round(w.percentUsed)}%`))
  if (u.credits) rows.push(glue(mono('Credit'), meter(u.credits.percentUsed), `${Math.round(u.credits.percentUsed)}%`))
  const resets = u.windows
    .map(w => ({ name: SHORT[w.label] ?? w.label, t: shortTime(w.resetsAt, now) }))
    .filter(r => r.t)
    .map(r => `${r.name} ${r.t}`)
  if (resets.length) rows.push(glue('Resets:', resets.join(' · ')))
  return rows.join(' ')
}

async function popup($: EngineInterface) {
  await refresh($, CLICK_TRIES).catch(() => undefined)
  const u = await read($, usageAtom)
  await $.ui.toast(usageLines(u, await $.clock.now()), { timeoutMs: 10_000 })
}

// ---------- drawing ----------

const hhmm = (iso: string | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const dayHhmm = (iso: string | undefined) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]
  return `${day} ${d.getDate()} ${mon} at ${hhmm(iso)}`
}
const within24h = (iso: string | undefined, now: number) => !!iso && new Date(iso).getTime() - now < 86_400_000

type Els = { Box: ElementConstructor<BoxProps>; Text: ElementConstructor<TextProps> }

const CURRENCY: Record<string, string> = { EUR: '€', USD: '$', GBP: '£' }
const money = (c: { currency: string }) => CURRENCY[c.currency] ?? `${c.currency} `

/** When a limit resets, as the card writes it. */
function resetText(w: UsageWindow, now: number) {
  const soon = within24h(w.resetsAt, now)
  const at = soon ? hhmm(w.resetsAt) : dayHhmm(w.resetsAt)
  return at ? `Resets ${soon ? 'at ' : ''}${at}` : ''
}

function bar(p: number, color: string, { Box }: Els, key: string) {
  const f = Math.max(0, Math.min(100, Math.round(p)))
  return (
    <Box key={key} flexDirection="row" height={1} width="100%">
      {f > 0 ? <Box flexGrow={f} height={1} backgroundColor={color} /> : null}
      {f < 100 ? <Box flexGrow={100 - f} height={1} backgroundColor={BAR.track} /> : null}
    </Box>
  )
}

function row(title: string, right: string, rightColor: string | undefined, sub: string, p: number, color: string, els: Els, key: string) {
  const { Box, Text } = els
  return (
    <Box key={key} flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold>{title}</Text>
        <Text bold color={rightColor}>{right}</Text>
      </Box>
      {sub ? <Text dimColor>{sub}</Text> : null}
      {bar(p, color, els, `${key}-bar`)}
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'plan-usage', description: 'Show your plan usage: 5-hour and weekly limits, usage credits, context window' })
    void refresh($).catch(() => undefined)
    $.clock.every(REFRESH_MS, () => {
      void refresh($).catch(() => undefined)
    })
    return next(e)
  })

  // A reply moved a limit: read the card's figures again.
  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      lastReplyAt = await $.clock.now()
      void refresh($).catch(() => undefined)
    }
    return next(e)
  })

  on('command.run', { command: 'plan-usage' }, async $ => {
    const opened = await openCard($)
    if (opened.isPlaced) return { text: 'Usage card opened.' }
    const u = await read($, usageAtom)
    return { text: u.windows.map(w => `${w.label}: ${w.percentUsed}%`).join(', ') || `Usage unavailable${u.note ? `: ${u.note}` : ''}.` }
  })

  // The button on the model row: the ring, filled and coloured to the fullest limit; a click shows the toast.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'terminal') return next(e)
    const u = await read($, usageAtom)
    // The fullest limit, as the app's button showed it.
    const first = u.status === 'ok' && u.windows.length ? u.windows.reduce((a, w) => (w.percentUsed > a.percentUsed ? w : a)) : undefined
    const { Box, Text, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        {await next(e)}
        <Button key="usage" plain dimColor label={ringGlyph(first?.percentUsed ?? 0)} onPress={() => popup($)}>
          <Text color={first ? tint(first.percentUsed) : BAR.track}>{ringGlyph(first?.percentUsed ?? 0)}</Text>
        </Button>
      </Box>
    )
  })

  // The card.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Link, Button } = els
    const u = await read($, usageAtom)
    const now = await $.clock.now()
    const parts = []
    if (u.status !== 'ok') {
      parts.push(
        <Text key="none" dimColor>
          {u.status === 'none' ? 'Plan limits do not apply to this sign-in (API key or cloud provider).' : `Usage is unavailable right now${u.note ? `: ${u.note}` : '.'}`}
        </Text>,
      )
    }
    if (u.plan) parts.push(<Text key="plan" dimColor>{`Claude ${u.plan}`}</Text>)
    if (u.status === 'ok' && u.note) parts.push(<Text key="note" dimColor>{u.stale && u.at ? `Figures from ${hhmm(new Date(u.at).toISOString())}: ${u.note}` : `Figures ${u.note}.`}</Text>)
    u.windows.forEach((w, i) => {
      const sub = [resetText(w, now), w.resetsIn ? `in ${w.resetsIn}` : ''].filter(Boolean).join(' · ')
      parts.push(row(w.label, `${Math.round(w.percentUsed)}%`, undefined, sub, w.percentUsed, tint(w.percentUsed), els, `w${i}`))
    })
    if (u.credits) {
      const c = u.credits
      const cur = money(c)
      parts.push(row('Usage credits', `${Math.round(c.percentUsed)}%`, c.percentUsed >= 75 ? tint(c.percentUsed) : undefined, `${cur}${c.spent} / ${cur}${c.monthlyLimit} spent`, c.percentUsed, tint(c.percentUsed), els, 'credits'))
    }
    if (u.context) {
      const x = u.context
      const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`)
      const sub = `${k(x.tokensUsed)} of ${k(x.contextWindow)} tokens${x.autoCompactsAtPercent ? ` · auto-compacts at ${x.autoCompactsAtPercent}%` : ''}`
      parts.push(row('This chat’s context', `${Math.round(x.percentUsed)}%`, undefined, sub, x.percentUsed, tint(x.percentUsed), els, 'ctx'))
    }
    const age = u.at ? Math.max(0, Math.round((now - u.at) / 1000)) : undefined
    return (
      <Box flexDirection="column" gap={1} paddingX={1}>
        {parts}
        <Box flexDirection="row" columnGap={2} alignItems="center">
          <Link key="manage" href={MANAGE_URL}>Manage usage on claude.ai</Link>
          <Button key="refresh" plain dimColor label="↻ refresh" onPress={() => refresh($)} />
        </Box>
        {age !== undefined ? <Text dimColor>{`Read ${age < 5 ? 'just now' : `${age} s ago`}; refreshes every minute and after each reply.`}</Text> : null}
      </Box>
    )
  })
}
