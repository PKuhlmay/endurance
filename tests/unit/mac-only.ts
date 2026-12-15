/**
 * Tests of what only a Mac does: the file system of a Mac ignores upper and lower case and the
 * form of a Unicode name, and installing and locating the app is a Mac feature. On another system
 * they are skipped, and the name of the test says why.
 */
export const onMac = process.platform === 'darwin'

/**
 * Tests written for the POSIX shell and the file system of a Mac or Linux: scripts that run by
 * their shebang, permission bits, symbolic links, names with quotes. They are skipped on Windows
 * (IDE-122), and the name of the test says why; every skip is a gap there.
 */
export const onWindows = process.platform === 'win32'
