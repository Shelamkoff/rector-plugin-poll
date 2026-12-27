import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const fixture = `
import { createEditor } from '@shelamkoff/rector-core'
import { createPollPlugin } from '@shelamkoff/rector-plugin-poll'

const results = (revision, north, south) => ({
  revision, total: north + south,
  options: [{ id: 'north', votes: north }, { id: 'south', votes: south }],
})
const events = []
const errors = []
let notify, pending
const dataSource = {
  async load() { return results('ballot-1', 1, 0) },
  subscribe({ onUpdate }) { notify = onUpdate },
  async vote({ pollId, optionIds, revision }) {
    pending = window.ballotState().buttons
    events.push({ pollId, optionIds, revision })
    return results('ballot-3', 2, 1)
  },
}
const holder = document.body.appendChild(document.createElement('main'))
window.editor = createEditor({
  holder,
  injectStyles: false,
  data: { version: '2.0.0', blocks: [{
    id: 'district-poll', type: 'poll', dataVersion: 1,
    data: { pollId: 'district-7', question: 'Choose a route', type: 'single',
      resultsMode: 'always', options: [{ id: 'north', text: 'North' }, { id: 'south', text: 'South' }] },
  }] },
  plugins: [createPollPlugin({ allowVoting: true, dataSource, onError: error => errors.push(error.message) })],
})
window.notifyOnVoteBlur = () => {
  const vote = document.activeElement
  if (vote?.tagName !== 'BUTTON' || vote.textContent !== 'Vote') {
    throw new Error('Focus must be on the visible Vote button')
  }
  let delivered = false
  const publish = () => {
    if (delivered) return
    delivered = true
    events.push('subscription callback')
    notify(results('ballot-2', 1, 1))
  }
  vote.addEventListener('blur', publish, { once: true })
  // Removing a focused button does not dispatch blur in every engine.
  // Custom element reactions still run synchronously inside that repaint.
  customElements.define('ballot-observer', class extends HTMLElement {
    disconnectedCallback() { publish() }
  })
  vote.append(document.createElement('ballot-observer'))
}
window.ballotState = () => ({
  events, errors, pending,
  buttons: [...holder.querySelectorAll('button')]
    .filter(button => button.textContent === 'Vote' || button.textContent === 'Submitting…')
    .map(button => ({ label: button.textContent, disabled: button.disabled })),
})
`

const retryFixture = `
import { createEditor } from '@shelamkoff/rector-core'
import { createPollPlugin } from '@shelamkoff/rector-plugin-poll'
import { EditorRenderer } from '@shelamkoff/rector-renderer'
import { createPollRenderer } from '@shelamkoff/rector-renderer-poll'

const holder = document.body.appendChild(document.createElement('main'))
const data = { version: '2.0.0', blocks: [{
  id: 'district-poll', type: 'poll', dataVersion: 1,
  data: { pollId: 'district-7', question: 'Choose a route', type: 'single',
    resultsMode: 'always', options: [{ id: 'north', text: 'North' }, { id: 'south', text: 'South' }] },
}] }
const results = (revision, choice) => ({
  revision, total: 3, currentUserVote: [choice],
  options: [{ id: 'north', votes: 2 }, { id: 'south', votes: 1 }],
})
window.start = surface => {
  const calls = window.calls = []
  const dataSource = {
    async load() { return results('1', 'north') },
    subscribe({ onUpdate }) { window.publish = (revision, choice = 'north') => onUpdate(results(revision, choice)) },
    async vote({ optionIds, revision }) {
      calls.push({ optionIds: [...optionIds], revision })
      if (calls.length === 1) return new Promise((resolve, reject) => {
        window.refuse = () => reject(new Error('Offline'))
      })
      return results('4', 'south')
    },
  }
  const config = { dataSource, onError(error) { window.failure = error.message } }
  if (surface === 'editor') {
    window.editor = createEditor({ holder, injectStyles: false, data,
      plugins: [createPollPlugin({ allowVoting: true, ...config })] })
  } else {
    const viewer = window.editor = new EditorRenderer({ injectStyles: false })
    viewer.registerRenderer(createPollRenderer(viewer.getClassPrefix(), {}, config))
    viewer.renderTo(data, holder)
  }
}
`

// A retained consumer installation can provide Rector Core, esbuild and Playwright.
// Set RECTOR_TEST_GRAPH to its directory and optionally RECTOR_TEST_PLAYWRIGHT
// to the entry point of a separate local Playwright installation.
// RECTOR_TEST_BROWSER selects chromium (default), webkit or firefox.
async function withPage(contents, exercise) {
  const graph = resolve(process.env.RECTOR_TEST_GRAPH ?? fileURLToPath(new URL('../..', import.meta.url)))
  const depend = createRequire(join(graph, 'package.json'))
  const { build } = depend('esbuild')
  const playwright = process.env.RECTOR_TEST_PLAYWRIGHT
    ? await import(pathToFileURL(resolve(process.env.RECTOR_TEST_PLAYWRIGHT)))
    : depend('playwright')
  const pollEntry = process.env.RECTOR_TEST_POLL_ENTRY
    ? resolve(process.env.RECTOR_TEST_POLL_ENTRY)
    : fileURLToPath(new URL('../../src/plugins/poll/index.js', import.meta.url))
  const bundle = await build({
    absWorkingDir: graph,
    stdin: { contents, resolveDir: graph, sourcefile: 'ballot-revision-fixture.js' },
    nodePaths: [join(graph, 'node_modules')],
    alias: { '@shelamkoff/rector-plugin-poll': pollEntry },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
  })

  const server = createServer((request, response) => {
    if (request.url === '/') {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end('<!doctype html><meta charset="utf-8"><script type="module" src="/fixture.js"></script>')
    } else if (request.url === '/fixture.js') {
      response.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle.outputFiles[0].contents)
    } else response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  let browser
  try {
    const engine = process.env.RECTOR_TEST_BROWSER ?? 'chromium'
    browser = await playwright[engine].launch({
      headless: true,
      executablePath: engine === 'chromium' ? process.env.RECTOR_TEST_CHROMIUM : undefined,
    })
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      return url.origin === origin ? route.continue() : route.abort()
    })
    await page.goto(origin)
    await exercise(page)
    assert.deepEqual(errors, [])
    await page.evaluate(() => window.editor.destroy())
  } finally {
    await browser?.close()
    server.close()
  }
}

test('a live update during Vote repaint submits the displayed ballot once', { timeout: 90_000 }, async () => {
  await withPage(fixture, async page => {
    await page.getByRole('button', { name: 'Select option: North', exact: true }).click({ timeout: 5_000 })
    const submit = page.getByRole('button', { name: 'Vote', exact: true })
    await submit.focus()
    await page.evaluate(() => window.notifyOnVoteBlur())
    await submit.press('Space', { timeout: 5_000 })
    assert.deepEqual(await page.evaluate(() => window.ballotState()), {
      events: ['subscription callback', { pollId: 'district-7', optionIds: ['north'], revision: 'ballot-1' }],
      errors: [],
      pending: [{ label: 'Submitting…', disabled: true }],
      buttons: [{ label: 'Vote', disabled: false }],
    })
  })
})

for (const surface of ['editor', 'renderer']) {
  test(surface + ' keeps an already confirmed ballot when the response is lost', { timeout: 90_000 }, async () => {
    await withPage(retryFixture, async page => {
      await page.evaluate(surface => window.start(surface), surface)
      const choices = page.locator('main button[aria-pressed]')
      await choices.nth(1).click()
      await page.getByRole('button', { name: 'Vote', exact: true }).click()
      await page.evaluate(() => { window.publish('2', 'south'); window.refuse() })
      await page.waitForFunction(() => window.failure === 'Offline')
      assert.equal(await page.getByRole('alert').count(), 0)
      assert.equal(await choices.nth(1).getAttribute('aria-pressed'), 'true')
      assert.deepEqual(await page.evaluate(() => window.calls), [{ optionIds: ['south'], revision: '1' }])
    })
  })

  test(surface + ' retries a failed vote with the submitted choice and latest live revision', { timeout: 90_000 }, async () => {
    await withPage(retryFixture, async page => {
      await page.evaluate(surface => window.start(surface), surface)
      const choices = page.locator('main button[aria-pressed]')
      const vote = page.getByRole('button', { name: 'Vote', exact: true })
      await choices.nth(1).click()
      await vote.click()
      await page.evaluate(() => { window.publish('2'); window.refuse() })
      await page.waitForFunction(() => window.failure === 'Offline')
      const failure = page.getByRole('alert')
      assert.equal(await failure.textContent(), 'Could not submit your vote')
      await page.evaluate(() => window.publish('3'))
      assert.equal(await failure.textContent(), 'Could not submit your vote')
      await vote.click()
      assert.deepEqual(await page.evaluate(() => window.calls), [
        { optionIds: ['south'], revision: '1' },
        { optionIds: ['south'], revision: '3' },
      ])
      assert.equal(await choices.nth(1).getAttribute('aria-pressed'), 'true')
      await failure.waitFor({ state: 'detached' })
    })
  })
}
