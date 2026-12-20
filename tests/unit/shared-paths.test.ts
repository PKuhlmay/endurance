// The one place that takes file system paths apart (IDE-117): Windows and Unix spellings.
import { describe, expect, it } from 'vitest'
import {
  baseName,
  breadcrumbs,
  childPath,
  fileUri,
  folderPart,
  hasWindowsNames,
  inRootSpelling,
  isAtOrBelowPath,
  isNetworkPath,
  isSamePath,
  isWindowsName,
  isWindowsPath,
  nativePath,
  parentPath,
  pathKey,
  pathOfFileUri,
  pathParts,
  relativePath,
  selfAndParents,
  separatorOf,
  tildePath,
  toSlashes,
} from '../../src/shared/paths'

const drive = 'C:\\Users\\x\\project'
const share = '\\\\server\\share\\project'
const unix = '/home/x/project'

describe('the form of a path', () => {
  it('tells a drive, a share and "~\\" from a Unix path', () => {
    expect([drive, 'c:/a', 'C:\\', 'C:', share, '//server/share', '~\\dev'].map(isWindowsPath)).toEqual(
      [true, true, true, true, true, true, true],
    )
    expect([unix, '/', 'src/a.ts', '~/dev', '/a\\b', 'c:x', 'a\\b'].map(isWindowsPath)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ])
    expect([separatorOf(drive), separatorOf(unix)]).toEqual(['\\', '/'])
  })

  it('writes a Windows path with slashes, or in the spelling of the system', () => {
    expect([toSlashes(drive), toSlashes('/a\\b')]).toEqual(['C:/Users/x/project', '/a\\b'])
    expect(['c:/Users/x', '//server/share/a', '/a/b'].map(nativePath)).toEqual([
      'C:\\Users\\x',
      '\\\\server\\share\\a',
      '/a/b',
    ])
  })
})

describe('names and folders', () => {
  it('knows which names Windows keeps as they are', () => {
    expect(['a.ts', '.gitignore', 'ä b', 'a.b.c'].map(isWindowsName)).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(['a\\b', 'a/b', 'a:b', 'a*', 'a?', 'a"', '<a', 'a>', 'a|', 'a.', 'a '].filter(isWindowsName)).toEqual([])
  })

  it('knows the names that are devices, with or without an extension (IDE-139)', () => {
    const devices = ['CON', 'con', 'PRN', 'Aux', 'NUL', 'COM1', 'com9', 'LPT3', 'COM¹', 'CONIN$', 'CONOUT$']
    expect(devices.filter(isWindowsName)).toEqual([])
    expect(['nul.txt', 'COM1.tar.gz', 'con .txt', 'LPT1.'].filter(isWindowsName)).toEqual([])
    expect(['console', 'com10', 'communal', 'a.con', 'nulls', 'con-1'].filter(isWindowsName)).toEqual([
      'console',
      'com10',
      'communal',
      'a.con',
      'nulls',
      'con-1',
    ])
  })

  it('knows control characters as no part of a name on Windows (IDE-139)', () => {
    expect(['a\u0001b', 'a\tb', 'a\nb', 'a\u001f', '\u0000'].filter(isWindowsName)).toEqual([])
  })

  it('tells a path over the network or to a device from a local one (IDE-139)', () => {
    const network = [
      '\\\\host\\share\\a',
      '//host/share/a',
      '\\\\?\\C:\\a',
      '\\\\?\\UNC\\host\\share',
      '\\\\.\\pipe\\x',
      '/net/host/a',
      '/net',
    ]
    expect(network.filter((path) => !isNetworkPath(path))).toEqual([])
    expect(['C:\\a', 'C:/a', '/Users/x', '/network/a', '/netx/a', '~\\a', 'a/b', '/'].filter(isNetworkPath)).toEqual([])
  })

  it('finds a stream or a device name below the drive of a path, and only there', () => {
    expect(
      [
        'C:\\a\\b.txt',
        'C:\\',
        '\\\\server\\share\\a\\b',
        'C:\\console\\a.con',
        '/home/x/nul',
        '/a/b:c',
      ].filter((path) => !hasWindowsNames(path)),
    ).toEqual([])
    expect(
      ['C:\\a\\nul', 'C:\\a\\file.txt:stream', 'c:/x/COM1.txt/y', '\\\\server\\share\\con', 'C:\\a\\b\u0001'].filter(
        hasWindowsNames,
      ),
    ).toEqual([])
  })

  it('takes the name after the last separator of the system', () => {
    expect(
      [
        `${drive}\\a.ts`,
        'C:\\Users/x\\sub/a.ts',
        `${share}\\a.ts`,
        `${unix}/a.ts`,
        '/p/odd\\name.ts',
        'src/a.ts',
        'a.ts',
        'C:\\',
      ].map(baseName),
    ).toEqual(['a.ts', 'a.ts', 'a.ts', 'a.ts', 'odd\\name.ts', 'a.ts', 'a.ts', ''])
  })

  it('finds the folder that holds an entry, and stops at a drive and a share', () => {
    expect(
      [
        `${drive}\\a.ts`,
        'C:\\Users/x',
        'C:\\Users',
        'C:\\',
        '\\\\server\\share\\a',
        '\\\\server\\share\\',
        '/a/b',
        '/a',
      ].map(parentPath),
    ).toEqual([
      drive,
      'C:\\Users',
      'C:\\',
      'C:\\',
      '\\\\server\\share\\',
      '\\\\server\\share\\',
      '/a',
      '/',
    ])
    expect([`${drive}\\a.ts`, 'src/a/b.ts', 'b.ts'].map(folderPart)).toEqual([drive, 'src/a', ''])
  })

  it('joins with the separator of the folder, also names that come with slashes', () => {
    expect([
      childPath(drive, 'a.ts'),
      childPath(drive, 'src/main/a.ts'),
      childPath('C:\\', 'a'),
      childPath('\\\\server\\share\\', 'a'),
      childPath('/a', 'b/c'),
      childPath('/', 'b'),
      childPath('/a\\', 'b'),
    ]).toEqual([
      `${drive}\\a.ts`,
      `${drive}\\src\\main\\a.ts`,
      'C:\\a',
      '\\\\server\\share\\a',
      '/a/b/c',
      '/b',
      '/a\\/b',
    ])
  })

  it('splits into the parts of the path, and lists the path with all folders above it', () => {
    expect(pathParts('C:\\a/b')).toEqual(['C:', 'a', 'b'])
    expect(pathParts('/a\\b/c')).toEqual(['', 'a\\b', 'c'])
    expect(selfAndParents('C:\\a\\b')).toEqual(['C:\\a\\b', 'C:\\a', 'C:'])
    expect(selfAndParents('/a/b')).toEqual(['/a/b', '/a'])
  })
})

describe('below a folder', () => {
  it('knows it on Windows whatever the case and the separators are', () => {
    expect(isAtOrBelowPath('c:\\users\\X\\Project\\a.ts', drive)).toBe(true)
    expect(isAtOrBelowPath('C:/Users/x/project', drive)).toBe(true)
    expect(isAtOrBelowPath(`${share}\\a`, '\\\\Server\\Share')).toBe(true)
    expect(isAtOrBelowPath('C:\\a', 'C:\\')).toBe(true)
    expect(isAtOrBelowPath(`${drive}-kopien\\a`, drive)).toBe(false)
    expect(isAtOrBelowPath(`${unix}/a`, unix)).toBe(true)
    expect(isAtOrBelowPath('/home/x/Project/a', unix)).toBe(false)
    expect([isSamePath(drive, 'c:/users/x/PROJECT'), isSamePath('/a', '/A')]).toEqual([true, false])
    expect([pathKey('C:\\İ\\A'), pathKey('/A\\B')]).toEqual(['c:/İ/a', '/A\\B'])
  })

  it('spells the way from the folder with slashes, null for the folder and what is outside', () => {
    expect([
      relativePath(drive, `${drive}\\src\\a.ts`),
      relativePath(drive, 'c:/USERS/x/project/Src/a.ts'),
      relativePath('C:\\', 'C:\\a.ts'),
      relativePath(share, `${share}\\a\\b`),
      relativePath(unix, `${unix}/src/a\\b.ts`),
      relativePath(drive, drive),
      relativePath(drive, 'D:\\other'),
      relativePath(unix, '/home/x/projects/a'),
    ]).toEqual(['src/a.ts', 'Src/a.ts', 'a.ts', 'a/b', 'src/a\\b.ts', null, null, null])
  })

  it('gives the crumbs from the project folder, or of the whole path outside of it', () => {
    expect(breadcrumbs(drive, `${drive}\\src\\a.ts`)).toEqual(['src', 'a.ts'])
    expect(breadcrumbs(unix, `${unix}/src/a.ts`)).toEqual(['src', 'a.ts'])
    expect(breadcrumbs(drive, 'D:\\other\\a.ts')).toEqual(['D:', 'other', 'a.ts'])
  })

  it('spells a path below the project the way the project folder is spelled', () => {
    expect(inRootSpelling(drive, 'c:/users/x/Project/src/a.ts')).toBe(`${drive}\\src\\a.ts`)
    expect(inRootSpelling(drive, 'c:\\users\\x\\project')).toBe(drive)
    expect(inRootSpelling(drive, 'D:\\a.ts')).toBe('D:\\a.ts')
    expect(inRootSpelling(unix, `${unix}/a.ts`)).toBe(`${unix}/a.ts`)
  })

  it('writes the home folder as "~"', () => {
    expect([
      tildePath('C:\\Users\\x\\dev\\a', 'C:\\Users\\x'),
      tildePath('c:\\users\\X', 'C:\\Users\\x'),
      tildePath('D:\\a', 'C:\\Users\\x'),
      tildePath('/home/x/dev/a', '/home/x'),
      tildePath('/home/x', '/home/x'),
      tildePath('/home/xy', '/home/x'),
    ]).toEqual(['~\\dev\\a', '~', 'D:\\a', '~/dev/a', '~', '/home/xy'])
  })
})

describe('file: URIs', () => {
  it('writes a drive, a share and a Unix path, with everything unusual escaped', () => {
    expect([
      fileUri('c:\\Users\\x\\my app @1\\a#b.ts'),
      fileUri('C:\\'),
      fileUri('\\\\server\\share\\a b.ts'),
      fileUri('/p/a b/c\\d.ts'),
    ]).toEqual([
      'file:///C:/Users/x/my%20app%20%401/a%23b.ts',
      'file:///C:/',
      'file://server/share/a%20b.ts',
      'file:///p/a%20b/c%5Cd.ts',
    ])
  })

  it('reads them back, also a drive as VS Code servers spell it', () => {
    expect(
      [
        'file:///c%3A/Users/x/a%20b.ts',
        'file:///C:/Users/x/a.ts',
        'file:///c:',
        'file://server/share/a%20b.ts',
        'file:///p/a%20b.ts',
        'file://localhost/p/a.ts',
        'https://example.com/a.ts',
        'file:///p/100%.ts',
        'file://',
      ].map(pathOfFileUri),
    ).toEqual([
      'C:\\Users\\x\\a b.ts',
      'C:\\Users\\x\\a.ts',
      'C:\\',
      '\\\\server\\share\\a b.ts',
      '/p/a b.ts',
      '/p/a.ts',
      null,
      null,
      null,
    ])
  })
})
