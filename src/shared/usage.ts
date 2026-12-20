/** Interface of the "usage" domain: what the whole app costs in memory and CPU. */
export const usageChannels = {
  /** UI to main: whether the window is in view and wants numbers. */
  watch: 'usage:watch',
  /** UI to main: whether the popover with the details is open. */
  detail: 'usage:detail',
  /** Main to UI: the latest sample. */
  changed: 'usage:changed',
} as const

/** What a group of processes uses. */
export interface UsagePart {
  processes: number
  /** Memory in bytes, summed over the processes; see `AppUsage.memoryBasis`. */
  memoryBytes: number
  /** Percent of one core, summed over the processes; can exceed 100. */
  cpuPercent: number
}

/** One process of the tree, for the list of the biggest. */
export interface UsageProcess {
  pid: number
  /** What it is, in the user's words: "Claude-Sitzung", "Fenster (Renderer)", "zsh", … */
  name: string
  /** In bytes, on the basis of `AppUsage.memoryBasis`. */
  memoryBytes: number
  /** Percent of one core. */
  cpuPercent: number
}

/**
 * What the memory numbers are: `footprint` is the physical footprint of macOS, which the
 * Activity Monitor shows as "Speicher"; `rss` is the resident size of `ps`, which counts what
 * processes share once per process and leaves out what macOS has compressed.
 */
export type MemoryBasis = 'footprint' | 'rss'

/** The app's process tree: the main process and everything that descends from it. */
export interface AppUsage {
  total: UsagePart
  /** The main process alone. */
  main: UsagePart
  /** Electron's own helpers: windows, GPU, network and other services. */
  electron: UsagePart
  /** Everything the app started: terminals, shells, Claude sessions, language servers. */
  programs: UsagePart
  /** The processes with the most memory, biggest first. */
  processes: UsageProcess[]
  /** All processes that are not in `processes`. */
  others: UsagePart
  memoryBasis: MemoryBasis
}

export interface UsageApi {
  /** Tells the main process whether to sample. Sampling stops while it is `false`. */
  watch(active: boolean): void
  /**
   * Tells the main process that the popover is open. Only then are the memory footprints read
   * often and the samples taken every two seconds (IDE-181).
   */
  detail(open: boolean): void
  onChanged(listener: (usage: AppUsage) => void): () => void
}
