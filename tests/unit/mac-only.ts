/**
 * Tests of what only a Mac does: the file system of a Mac ignores upper and lower case and the
 * form of a Unicode name, and installing and locating the app is a Mac feature. On another system
 * they are skipped, and the name of the test says why.
 */
export const onMac = process.platform === 'darwin'
