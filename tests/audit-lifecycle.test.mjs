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

test('removing the only local choice lets the same voter vote again exactly once', t => {
  const { editor, holder, choices, saved, vote } = ballot(t)
  holder.querySelector('[data-poll-action="type"]').click()
  assert.equal(saved().type, 'single')
  choices()[0].click()
  vote()
  const original = saved()
  holder.querySelector('[data-option-id="a"] .oe-poll__option-remove').click()
  const afterRemoval = saved()
  assert.equal(afterRemoval.initialResults.total, 0)
  choices()[0].click()
  vote()
  const revised = saved()
  assert.deepEqual(revised.initialResults, {
    total: 1, currentUserVote: ['b'],
    options: [{ id: 'b', votes: 1 }, { id: 'c', votes: 0 }],
  })
  assert.equal(holder.querySelector('.oe-poll__result-pct').textContent, '100%')
  assert.ok(editor.undo())
  assert.deepEqual(saved(), afterRemoval)
  assert.ok(editor.undo())
  assert.deepEqual(saved(), original)
  assert.ok(editor.redo())
  assert.deepEqual(saved(), afterRemoval)
  assert.ok(editor.redo())
  assert.deepEqual(saved(), revised)
})

test('adding a draft option after voting records zero votes with either authoring command', t => {
  const { editor, holder, choices, saved, vote } = ballot(t)
  choices()[0].click()
  vote()
  const before = saved()
  holder.querySelector('.oe-poll__option-add').click()
  const after = saved()
  assert.equal(after.options.length, 4)
  assert.deepEqual(after.initialResults.options, [
    ...before.initialResults.options, { id: after.options[3].id, votes: 0 },
  ])
  assert.ok(editor.undo())
  assert.deepEqual(saved(), before)

  const { shortcuts } = createPollPlugin().capabilities
  const inserted = shortcuts.handle({ key: 'Enter', fieldKey: 'option:a' }, before, {
    createId: () => 'draft',
  })
  assert.deepEqual(inserted.data.initialResults.options, [
    { id: 'a', votes: 1 }, { id: 'draft', votes: 0 }, { id: 'b', votes: 0 }, { id: 'c', votes: 0 },
  ])
})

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

test('live confirmation survives an author edit, a late load and a failed vote response', async t => {
  const errors = [], votes = []
  let feed, finishLoad
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const results = (revision, currentUserVote) => ({
    revision, total: 1, currentUserVote,
    options: currentUserVote.map(id => ({ id, votes: 1 })),
  })
  const { editor, holder, choices, selection, saved, vote } = ballot(t, {
    onError: error => errors.push(error),
    dataSource: {
      subscribe(context) { feed = context },
      load() { return new Promise(resolve => { finishLoad = resolve }) },
      vote(request) { return new Promise((resolve, reject) => votes.push({ ...request, resolve, reject })) },
    },
  })
  await settle()
  feed.onUpdate(results('2', []))
  choices()[0].click()
  choices()[2].click()
  editor.blocks.update('one', ({ data }) => ({ data: { ...data, question: 'Where next?' } }))
  finishLoad(results('1', ['b']))
  await settle()
  assert.deepEqual(selection(), ['a', 'c'])
  vote()
  assert.equal(votes[0].revision, '2')
  feed.onUpdate(results('3', ['c', 'a']))
  const failure = new Error('lost response')
  votes[0].reject(failure)
  await settle()
  assert.deepEqual(errors, [failure])
  assert.equal(holder.querySelector('[role=alert]'), null)
  assert.deepEqual(selection(), ['a', 'c'])
  assert.equal(saved().initialResults, undefined)
  assert.equal(editor.undo(), true)
  assert.equal(saved().question, 'Where?')
  assert.deepEqual(selection(), ['a', 'c'])
  assert.equal(editor.canUndo, false)
  choices()[2].click()
  vote()
  assert.equal(votes[1].revision, '3')
  assert.deepEqual(votes[1].optionIds, ['a'])
  votes[1].resolve(results('4', ['a']))
  await settle()
  assert.deepEqual(selection(), ['a'])
})

test('the settings menu and the author controls agree after cycling result visibility and undoing', t => {
  const { editor, holder, saved } = ballot(t)
  const { settings } = createPollPlugin({ injectStyles: false }).capabilities
  const actions = () => settings.actions(saved())
  const active = () => actions().filter(action => action.active).map(action => action.id)
  const press = id => holder.querySelector('[data-poll-action="' + id + '"]').click()
  assert.deepEqual(active(), ['multiple', 'results-afterVote'])
  assert.deepEqual(actions().map(action => action.label.key),
    ['single', 'multiple', 'resultsAlways', 'resultsAfterVote', 'resultsHidden', 'sort'])
  for (const action of actions()) {
    assert.ok(Object.isFrozen(action) && Object.isFrozen(action.label))
  }
  assert.ok(!Object.hasOwn(actions().at(-1), 'active'))
  const original = saved()
  for (const mode of ['hidden', 'always', 'afterVote']) {
    press('results')
    assert.deepEqual(active(), ['multiple', 'results-' + mode])
  }
  press('type')
  assert.deepEqual(active(), ['single', 'results-afterVote'])
  press('sort')
  assert.deepEqual(saved().options.map(option => option.id), ['a', 'c', 'b'])
  press('reset')
  assert.equal(saved().question, '')
  for (let i = 0; i < 6; i++) assert.equal(editor.undo(), true)
  assert.deepEqual(saved(), original)
  assert.equal(editor.canUndo, false)
})
