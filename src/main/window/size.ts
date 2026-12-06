/** The size of the window at the first start. */
export const defaultWindowSize = { width: 1280, height: 800 } as const

/** Every area of the layout keeps a usable size down to here (renderer, stores/layout.ts). */
export const minimumWindowSize = { width: 960, height: 600 } as const
