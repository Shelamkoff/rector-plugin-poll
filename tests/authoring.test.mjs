import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { createEditor } from '@shelamkoff/rector-core'
import { createPollPlugin } from '@shelamkoff/rector-plugin-poll'

test('retry preserves the selected option and uses the latest server revision', async t => {
  const { window } = new JSDOM('<main></main>', { url: 'https://example.test/', pretendToBeVisual: true })
  t.after(() => window.close())
  const holder = window.document.querySelector('main')
  const votes = []
  let publish, signal
  let closed = 0
  const result = revision => ({
    revision, total: 3, options: [{ id: 'a', votes: 2 }, { id: 'b', votes: 1 }],
  })
  const dataSource = {
    async load() { return result('1') },
    subscribe(context) {
      publish = context.onUpdate
      signal = context.signal
      return () => { closed++ }
    },
    async vote({ optionIds, pollId, revision }) {
      votes.push({ optionIds, pollId, revision })
      if (votes.length === 1) throw new Error('Try again')
      return { ...result('3'), currentUserVote: ['b'] }
    },
  }
  const plugin = createPollPlugin({ injectStyles: false, allowVoting: true, dataSource, onError() {} })
  const block = { id: 'one', type: plugin.type, dataVersion: 1, data: {
    pollId: 'trip', question: 'Where?', type: 'single', resultsMode: 'always',
    options: [{ id: 'a', text: 'North' }, { id: 'b', text: 'South' }],
  } }
  const editor = createEditor({
    holder, plugins: [plugin], injectStyles: false,
    locale: { 'plugin.poll.title': 'Poll' },
    data: { version: '2.0.0', blocks: [block] },
  })
  t.after(() => editor.destroy())
  const data = () => editor.save().blocks[0].data
  const flush = () => new Promise(resolve => setImmediate(resolve))
  await flush()
  const choices = () => holder.querySelectorAll('button[aria-pressed]')
  const vote = () => [...holder.querySelectorAll('button')].find(button => button.textContent === 'Vote')
  assert.equal(vote().disabled, true)
  choices()[1].click()
  vote().click()
  await flush()
  assert.equal(holder.querySelector('[role=alert]') != null, true)
  publish(result('2'))
  assert.equal(choices()[1].getAttribute('aria-pressed'), 'true')
  vote().click()
  await flush()
  assert.deepEqual(votes, [
    { pollId: 'trip', optionIds: ['b'], revision: '1' },
    { pollId: 'trip', optionIds: ['b'], revision: '2' },
  ])
  assert.equal(holder.querySelector('[role=alert]'), null)
  assert.equal(data().initialResults, undefined)
  editor.destroy()
  assert.equal(signal.aborted, true)
  assert.equal(closed, 1)
  publish(result('4'))
  assert.equal(holder.childElementCount, 0)
})

test('line breaks in a poll option separate words in its voting control name', t => {
  const { window } = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const holder = window.document.querySelector('main')
  const plugin = createPollPlugin({ injectStyles: false, allowVoting: true })
  const text = '<b>New<br>York</b> City'
  const block = { id: 'cities', type: 'poll', ...plugin.schema.encode({
    question: 'Where?', options: [{ id: 'a', text }, { id: 'b', text: 'Berlin' }],
  }) }
  const editor = createEditor({
    holder, plugins: [plugin], injectStyles: false,
    locale: { 'plugin.poll.title': 'Poll' },
    data: { version: '2.0.0', blocks: [block] },
  })
  t.after(() => { editor.destroy(); window.close() })
  const label = () => holder.querySelector('button[aria-pressed]').getAttribute('aria-label')
  assert.equal(label(), 'Select option: New York City')
  assert.equal(editor.save().blocks[0].data.options[0].text, text)
  editor.blocks.update('cities', ({ data }) => ({
    data: { ...data, options: [{ id: 'a', text: 'San<br>Diego' }, data.options[1]] },
  }))
  assert.equal(label(), 'Select option: San Diego')
  assert.equal(editor.undo(), true)
  assert.equal(label(), 'Select option: New York City')
})
