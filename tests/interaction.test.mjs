import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { createEditor } from '@shelamkoff/rector-core'
import { createPollPlugin } from '@shelamkoff/rector-plugin-poll'

test('limiting visible voters preserves saved voter records through a local vote and history', t => {
  const { window } = new JSDOM('<main></main>', { url: 'https://reader.test/', pretendToBeVisual: true })
  const holder = window.document.querySelector('main')
  const plugin = createPollPlugin({ injectStyles: false, maxVoters: 1, allowVoting: true })
  const initial = {
    pollId: 'trip', type: 'single', resultsMode: 'always', question: 'Trip?',
    options: [{ id: 'a', text: 'North' }, { id: 'b', text: 'West' }],
    initialResults: {
      total: 3, options: [{ id: 'a', votes: 2 }, { id: 'b', votes: 1 }],
      votersTotal: 3, voters: [
        { id: 'one', name: 'Ada', avatar: '/ada.png', optionIds: ['a'] },
        { id: 'two', name: 'Max', optionIds: ['b'] },
      ],
    },
  }
  const block = { type: plugin.type, id: 'one', ...plugin.schema.encode(initial) }
  const editor = createEditor({
    holder, injectStyles: false, plugins: [plugin], locale: { 'plugin.poll.title': 'Poll' },
    data: { version: '2.0.0', blocks: [block] },
  })
  t.after(() => { editor.destroy(); window.close() })
  const saved = () => editor.save().blocks[0].data
  const section = holder.querySelector('.oe-poll__voters')
  assert.match(section.textContent, /Voters: 3/)
  assert.deepEqual([...section.querySelectorAll('li')].map(li => li.textContent), ['Ada'])
  assert.equal(section.querySelector('img').getAttribute('src'), '/ada.png')
  assert.equal(saved().initialResults.voters.length, 2)
  assert.equal(editor.canUndo, false)

  holder.querySelector('button[data-option-id="b"]').click()
  holder.querySelector('.oe-poll__submit').click()
  const voted = saved().initialResults
  assert.equal(voted.total, 4)
  assert.deepEqual(voted.voters, initial.initialResults.voters)
  assert.equal(holder.querySelectorAll('.oe-poll__voters li').length, 1)
  assert.ok(editor.undo())
  assert.deepEqual(saved().initialResults, initial.initialResults)
  assert.ok(editor.redo())
  assert.deepEqual(saved().initialResults, voted)
  assert.equal(holder.querySelectorAll('.oe-poll__voters li').length, 1)
})
