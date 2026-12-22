export type UsageWindow = { label: string; percentUsed: number; resetsAt?: string; resetsIn?: string }

export type UsageCredits = { percentUsed: number; spent: string; monthlyLimit: string; currency: string }

export type UsageContext = { tokensUsed: number; contextWindow: number; percentUsed: number; autoCompactsAtPercent?: number }

export type UsageSnapshot = {
  /** ok: figures below; none: plan limits do not apply (API key, Bedrock, Vertex, gateway); unavailable: could not be read now. */
  status: 'ok' | 'none' | 'unavailable'
  plan?: string
  windows: UsageWindow[]
  credits?: UsageCredits
  context?: UsageContext
  /** Why the figures are missing, when they are. */
  note?: string
  /** The last good figures, kept because the latest reading failed. */
  stale?: boolean
  /** When this snapshot was read, ms since the epoch. */
  at: number
}

declare module 'claude-code' {
  interface PluginState {
    'usage': {
      usage: Shaped<UsageSnapshot>
    }
  }
}
