import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { createEditor } from '@shelamkoff/rector-core'
import { createPollPlugin } from '@shelamkoff/rector-plugin-poll'

function ballot(t, config = {}) {
  const { window } = new JSDOM('<main></main>', { url: 'https://reader.test/', pretendToBeVisual: true })
  const holder = window.document.querySelector('main')
  const plugin = createPollPlugin({ injectStyles: false, allowVoting: true, ...config })
  const initial = {
    pollId: 'trip', type: 'multiple', resultsMode: 'afterVote', question: 'Where?',
    options: [{ id: 'a', text: 'North' }, { id: 'b', text: 'West' }, { id: 'c', text: 'South' }],
  }
  const editor = createEditor({
    holder, plugins: [plugin], injectStyles: false, locale: { 'plugin.poll.title': 'Poll' },
    data: { version: '2.0.0', blocks: [{ id: 'one', type: plugin.type, ...plugin.schema.encode(initial) }] },
  })
  t.after(() => { editor.destroy(); window.close() })
  const choices = () => [...holder.querySelectorAll('.oe-poll__option-marker')]
  const selection = () => choices().filter(el => el.getAttribute('aria-pressed') === 'true').map(el => el.dataset.optionId)
  const saved = () => editor.save().blocks[0].data
  const vote = () => holder.querySelector('.oe-poll__submit').click()
  return { editor, holder, choices, selection, saved, vote }
}

test('local multi-choice voting, revising a vote and undo preserve one voter and exact option counts', t => {
  const { editor, choices, selection, saved, vote } = ballot(t)
  const before = saved()
  choices()[0].click()
  choices()[1].click()
  assert.deepEqual(selection(), ['a', 'b'])
  assert.deepEqual(saved(), before)
  vote()
  const first = saved()
  assert.equal(first.initialResults.total, 1)
  assert.deepEqual(first.initialResults.options.map(option => option.votes), [1, 1, 0])
  choices()[0].click()
  choices()[2].click()
  vote()
  const second = saved()
  assert.equal(second.initialResults.total, 1)
  assert.deepEqual(second.initialResults.options.map(option => option.votes), [0, 1, 1])
  assert.ok(editor.undo())
  assert.deepEqual(saved(), first)
  assert.deepEqual(selection(), ['a', 'b'])
  assert.ok(editor.undo())
  assert.deepEqual(saved(), before)
  assert.deepEqual(selection(), [])
  assert.ok(editor.redo())
  assert.ok(editor.redo())
  assert.deepEqual(saved(), second)
  assert.deepEqual(selection(), ['b', 'c'])
})

test('replacing a poll during a vote disconnects the old feed and isolates the next ballot', async t => {
  const feeds = [], votes = [], errors = [], closed = []
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const { editor, holder, choices, selection, saved, vote } = ballot(t, {
    onError: error => errors.push(error),
    dataSource: {
      subscribe(feed) {
        feeds.push(feed)
        return () => closed.push(feed.pollId)
      },
      async load({ pollId }) {
        return { revision: pollId, total: 0, options: [] }
      },
      vote(request) {
        return new Promise((resolve, reject) => votes.push({ ...request, resolve, reject }))
      },
    },
  })
  await settle()
  choices()[1].click()
  vote()
  assert.equal(votes.length, 1)
  assert.deepEqual(votes[0].optionIds, ['b'])
  editor.blocks.update('one', ({ data }) => ({ data: { ...data, pollId: 'return' } }))
  await settle()
  assert.equal(votes[0].signal.aborted, true)
  assert.equal(feeds[0].signal.aborted, true)
  assert.deepEqual(closed, ['trip'])
  assert.deepEqual(selection(), [])
  const next = saved()
  choices()[2].click()
  vote()
  votes[0].reject(new Error('late vote'))
  feeds[0].onError(new Error('late update'))
  feeds[0].onUpdate({ total: 1, options: [{ id: 'a', votes: 1 }], currentUserVote: ['a'] })
  await settle()
  assert.deepEqual(errors, [])
  assert.equal(holder.querySelector('.oe-poll__submit').disabled, true)
  assert.deepEqual(selection(), ['c'])
  assert.equal(votes[1].pollId, 'return')
  assert.equal(votes[1].revision, 'return')
  votes[1].resolve({ revision: 'confirmed', total: 1, options: [{ id: 'c', votes: 1 }], currentUserVote: ['c'] })
  await settle()
  assert.equal(holder.querySelector('.oe-poll__submit').disabled, false)
  assert.deepEqual(saved(), next)
  assert.deepEqual(selection(), ['c'])
  assert.ok(editor.undo())
  assert.equal(saved().pollId, 'trip')
  assert.equal(editor.canUndo, false)
  assert.deepEqual(closed, ['trip', 'return'])
})
