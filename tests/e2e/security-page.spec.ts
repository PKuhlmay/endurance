import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from './harness'
import { png } from './image-files'

declare global {
  interface Window {
    violations: string[]
  }
  // In the main process of the app under test.
  var outsideRequests: string[]
}

/*
 * What a script in the page may do (IDE-136, IDE-142). The page is not trusted to stay clean: any
 * code that gets into it must find a page that reaches nothing but its own files. The probes are
 * the ones of the security audit, which read a file outside of every project from a `file:` page.
 */

test('a script in the page cannot read a file outside of every project', async ({ endurance }) => {
  const { page, tempDir } = endurance
  const outside = join(tempDir, 'outside')
  mkdirSync(outside)
  const secret = join(outside, 'secret.txt')
  const picture = join(outside, 'secret.png')
  writeFileSync(secret, 'TOP-SECRET-OUTSIDE-ANY-PROJECT')
  writeFileSync(picture, png(8, 8))

  const result = await page.evaluate(
    async ({ secretUrl, pictureUrl }) => {
      const reached: Record<string, string> = {}
      try {
        reached.fetch = await (await fetch(secretUrl)).text()
      } catch {
        reached.fetch = 'refused'
      }
      reached.xhr = await new Promise<string>((resolve) => {
        const request = new XMLHttpRequest()
        request.onload = () => resolve(request.responseText)
        request.onerror = () => resolve('refused')
        try {
          request.open('GET', secretUrl)
          request.send()
        } catch {
          resolve('refused')
        }
      })
      reached.image = await new Promise<string>((resolve) => {
        const image = new Image()
        image.onload = () => resolve(`loaded ${image.naturalWidth}x${image.naturalHeight}`)
        image.onerror = () => resolve('refused')
        image.src = pictureUrl
      })
      return reached
    },
    { secretUrl: pathToFileURL(secret).href, pictureUrl: pathToFileURL(picture).href },
  )

  expect(result).toEqual({ fetch: 'refused', xhr: 'refused', image: 'refused' })
})

test('the page is on the scheme of the app, which serves nothing but its own files', async ({
  endurance,
}) => {
  const { app, page } = endurance
  const origin = await page.evaluate(() => ({ protocol: location.protocol, host: location.host }))
  expect(origin).toEqual({ protocol: 'endurance:', host: 'app' })

  const answers = await app.evaluate(async ({ net }) => {
    const ask = async (url: string, method = 'GET'): Promise<[number, string]> => {
      const response = await net.fetch(url, { method })
      return [response.status, (await response.text()).slice(0, 40)]
    }
    return {
      page: (await ask('endurance://app/index.html'))[0],
      otherHost: (await ask('endurance://other/index.html'))[0],
      // Chromium resolves `%2e%2e` before the app sees the address: the file is not there.
      encodedParent: (await ask('endurance://app/%2e%2e/main/index.js'))[0] === 200,
      encodedSlash: (await ask('endurance://app/..%2fmain%2findex.js'))[0],
      post: (await ask('endurance://app/index.html', 'POST'))[0],
    }
  })
  expect(answers).toEqual({
    page: 200,
    otherHost: 403,
    encodedParent: false,
    encodedSlash: 403,
    post: 405,
  })
})

test('the page comes with a policy that names what it may load, as a header', async ({
  endurance,
}) => {
  const { app, page } = endurance
  const policy = await app.evaluate(
    async ({ net }, url) => (await net.fetch(url)).headers.get('content-security-policy'),
    page.url(),
  )

  expect(policy).toContain("default-src 'none'")
  for (const directive of ['connect-src', 'media-src', 'font-src', 'worker-src', 'frame-ancestors']) {
    expect(policy, directive).toContain(directive)
  }
  // The page itself carries no second, weaker policy as a meta tag.
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').count()).toBe(0)
})

test('the page starts no request, worker or media of its own, and the policy says so', async ({
  endurance,
}) => {
  const { page } = endurance
  await page.evaluate(() => {
    window.violations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.violations.push(event.effectiveDirective)
    })
  })

  const outcome = await page.evaluate(async () => {
    const results: Record<string, string> = {}
    try {
      await fetch(location.href)
      results.fetch = 'reached'
    } catch {
      results.fetch = 'refused'
    }
    try {
      new Worker(URL.createObjectURL(new Blob(['postMessage(1)'])))
      results.worker = 'started'
    } catch {
      results.worker = 'refused'
    }
    const audio = new Audio()
    audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA='
    audio.load()
    return results
  })
  await expect.poll(() => page.evaluate(() => window.violations)).toEqual(
    expect.arrayContaining(['connect-src', 'worker-src', 'media-src']),
  )
  expect(outcome.fetch).toBe('refused')
})

test('raw HTML in a Markdown file loads nothing from outside of the project', async ({
  endurance,
}) => {
  const { app, page, tempDir } = endurance
  const outside = join(tempDir, 'outside')
  mkdirSync(outside)
  const picture = join(outside, 'secret.png')
  writeFileSync(picture, png(8, 8))
  await app.evaluate(({ session }) => {
    globalThis.outsideRequests = []
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      if (/outside|audit-probe/.test(details.url)) globalThis.outsideRequests.push(details.url)
      done({})
    })
  })

  const [root = ''] = await endurance.openProjects('demo')
  writeFileSync(
    join(root, 'README.md'),
    [
      '# Probe',
      '',
      `<video id="v1" poster="${picture}" width="40" height="40"></video>`,
      '<video id="v2" poster="//audit-probe.invalid/share/x.png"></video>',
      `<audio id="a1" src="${picture}"></audio>`,
      `<svg width="20" height="20"><image id="s1" href="${picture}" width="20" height="20"/></svg>`,
      `<img id="i1" src="${picture}">`,
      '',
    ].join('\n'),
  )
  await expect(page.getByRole('tree')).toBeVisible()
  await page.getByRole('tree').getByRole('treeitem', { name: 'README.md', exact: true }).click()
  await page
    .getByRole('group', { name: 'Ansicht' })
    .getByRole('button', { name: 'Vorschau', exact: true })
    .click()
  await expect(
    page.getByTestId('markdown-preview').locator('article').getByRole('heading', { name: 'Probe' }),
  ).toBeVisible()
  await page.waitForTimeout(1000)

  expect(await app.evaluate(() => globalThis.outsideRequests)).toEqual([])
})

test('the page is granted no permission but the one to copy', async ({ endurance }) => {
  const { app, page } = endurance
  const outcome = await page.evaluate(async () => {
    const failure = async (run: () => Promise<unknown>): Promise<string> => {
      try {
        await run()
        return 'granted'
      } catch (error) {
        return error instanceof DOMException ? error.name : String(error)
      }
    }
    return {
      notification: await Notification.requestPermission(),
      camera: await failure(() => navigator.mediaDevices.getUserMedia({ video: true })),
      location: await new Promise<number>((resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve(0),
          (error) => resolve(error.code),
        )
      }),
      clipboardRead: await failure(() => navigator.clipboard.readText()),
      copy: await failure(() => navigator.clipboard.writeText('copied by the page')),
    }
  })

  expect(outcome).toEqual({
    notification: 'denied',
    // A computer without a camera (a CI runner) says that before anybody is asked.
    camera: expect.stringMatching(/^(NotAllowedError|NotFoundError)$/) as string,
    location: 1,
    clipboardRead: 'NotAllowedError',
    copy: 'granted',
  })
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('copied by the page')
})
