/**
 * The arguments for `footprint`: every process by its pid, the sizes in bytes, and not the
 * table of memory categories of each process. The command is ~15 ms per process, so the caller
 * does not run it on every sample.
 */
export function footprintArguments(pids: readonly number[]): string[] {
  return [...pids.flatMap((pid) => ['-p', String(pid)]), '--noCategories', '-f', 'bytes']
}

/** "Electron Helper (Renderer) [17105]: 64-bit    Footprint: 68879752 B (16384 bytes per page)" */
const linePattern = /\[(\d+)\]:\s+\S+\s+Footprint:\s+(\d+) B\b/

/**
 * Reads the output of `footprint`: the physical footprint in bytes of each process asked for.
 * `footprint` reads a number that is not a running process as a name and then lists whatever has
 * it in its name, so processes that were not asked for are left out here.
 */
export function parseFootprint(output: string, pids: ReadonlySet<number>): Map<number, number> {
  const result = new Map<number, number>()
  for (const line of output.split('\n')) {
    const match = linePattern.exec(line)
    if (match === null) continue
    const pid = Number(match[1])
    if (pids.has(pid)) result.set(pid, Number(match[2]))
  }
  return result
}

/**
 * What Linux has in place of `footprint`: the proportional set size in /proc/<pid>/smaps_rollup,
 * the process's own memory plus its share of what it shares. In bytes, or null if there is none.
 */
export function parseSmapsRollup(text: string): number | null {
  const match = /^Pss:\s+(\d+) kB$/m.exec(text)
  return match === null ? null : Number(match[1]) * 1024
}
