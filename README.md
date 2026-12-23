# usage: your Claude plan usage on the model row

A Claude Code mod for the Claude desktop app. It puts your plan usage back where it used to be, on the model row beside `Opus 5.5 Medium`, so you can check it while the sessions sidebar is hidden.

## What it shows

![The ring on the model row of the Claude desktop app, just left of the model name](docs/model-row.png)

*The ring on the model row, left of `Opus 5.5 Medium`: here blue and three quarters full.*

**On the model row** sits a small ring, filled in quarter steps to your fullest plan limit, whichever of the 5-hour and weekly limits is higher:

<img src="docs/ring-steps.svg" height="24" alt="The ring at 0%, 25%, 50%, 75% and 100%: empty, a quarter, half, three quarters and full">

Its colour follows the same figure:

| Fullest limit | Ring | Example |
| --- | --- | --- |
| below 75% | blue | <img src="docs/ring-blue.svg" height="20" alt="Blue ring, half full"> 50% |
| 75% to 89% | orange | <img src="docs/ring-orange.svg" height="20" alt="Orange ring, three quarters full"> 80% |
| 90% and above | red | <img src="docs/ring-red.svg" height="20" alt="Red ring, full"> 97% |

These pictures are drawn for this page. In the app the ring is a text glyph of the same shape (🞅 ◔ ◑ ◕ ◉), chosen because these five render at one size in the app's font: the more obvious ○ and ● come out much smaller there, and ◯ much larger. The full ring is ◉, which reads as a solid disc at row size.

**A click on the ring** shows a toast in the top-right corner for 10 seconds (a click on the toast dismisses it):

```
usage: Claude Pro
5hours ▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱ 5%
Weekly ▰▰▰▰▰▰▰▰▰▰▰▱▱▱▱▱ 69%
Credit ▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰▰ 97%
Resets: 5-hour 15:30 · Weekly Thu 08:00
```

The labels use Unicode's monospace letters so the bars line up in the toast's proportional font. Reset times are in your local time, with the weekday when the reset is more than a day away. Rows without a figure (no usage credits on the plan, say) are left out.

**`/plan-usage`** opens the full card as a pane: each limit with its reset time and countdown, usage credits spent against the monthly limit, this chat's context window (tokens used and where auto-compact starts), a link to the usage page on claude.ai and a refresh button.

## Where the figures come from

From the desktop app's own `get_usage` tool, the source of the app's usage card, so the percentages, reset times and credits match what the app shows. Outside the desktop app the mod falls back to the rate-limit windows the engine reads from each reply. The figures are read when a session starts, every minute, after any reply that moves a limit, and on each click.

The app's tool often answers that it cannot read the plan just now and succeeds a moment later, so a click asks it up to three times, a second apart, before falling back, and after a failed reading the mod asks again 15 seconds later rather than at the next minute. When it still cannot read the plan, the fresher of two stand-ins is shown: the last good reading of the app's card, its title marked with its time (`Claude Pro (as of 10:52)`), or the 5-hour and weekly figures of this chat's last reply, with the plan name and credits of the last good reading. The last reply's figures do not move with use in other chats, which is why the mod prefers the card.

When plan limits do not apply (an API key, Bedrock, Vertex or a gateway) the ring stays empty and grey, and the toast says so.

## Install

From a shell:

```bash
claude plugin install usage --marketplace artessen/claude-code-usage
```

At the prompt of a Claude Code terminal session:

```
/plugin install usage --marketplace artessen/claude-code-usage
```

Answer `y` to add the marketplace and pick the user scope, so the ring shows in every chat. In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `artessen/claude-code-usage`, then **Add plugin**. A mod installed from a terminal at the user scope also loads in the desktop app's local sessions. Open chats pick it up when they restart.

## Limitations

The model row gives mods one small slot, at the right of the row where the app's mode labels go, and the app draws that slot as a single line of plain text. That sets the design:

- **No hover card.** The slot shows a tooltip only when its text is cut off, so usage appears on a click instead of on hover.
- **No drawn ring.** The slot drops SVG and other drawings, so the ring is a text glyph in four steps rather than the app's smooth ring.
- **The toast starts with the mod's name** (`usage:`). The app adds it to every mod's toast; the mod's first line, `Claude Pro`, completes it.
- **The full card opens as a side pane**, as every mod pane does in the desktop app; the app offers mods no popover.
- **Not shown:** the account email, the "What's contributing to your limits usage?" breakdown and one-off offers on the app's own card, which the app does not expose to mods.

Built for the desktop app. In a terminal session the ring shows as a button among the footer's mode labels, drawn by the terminal's own rules.

## Development

The mod is one hooks module, `hooks/register.tsx`, with its state contract in `types/index.d.ts`. Load the folder directly while working on it, then check and test it:

```bash
claude --plugin-dir /path/to/claude-code-usage
```

```bash
claude plugin validate /path/to/claude-code-usage
```

```bash
claude plugin test /path/to/claude-code-usage
```

## Acknowledgements

The development of this mod was assisted by Claude (Anthropic), see [`ACKNOWLEDGEMENTS.md`](ACKNOWLEDGEMENTS.md).

## Licence

MIT, see [LICENSE](LICENSE).
