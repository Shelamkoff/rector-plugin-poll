// @ts-check
import { collectDefinitionStyles } from '@shelamkoff/rector-model/plugins/shared/definitionStyles.js'
import { invokeObserver, reportWarning } from '@shelamkoff/rector-model/shared/invokeObserver.js'
import { equalJsonValue } from '@shelamkoff/rector-model/shared/jsonData.js'
import { isRichTextEmpty } from '@shelamkoff/rector-model/shared/richTextEmpty.js'
import { snapshotConfigMethods } from '@shelamkoff/rector-model/plugins/shared/configRecords.js'
import { synchronousResult } from '@shelamkoff/rector-model/shared/synchronousResult.js'
import { pollDataSchema } from '@shelamkoff/rector-model/shared/blockSchemas/poll.js'
import { retainControlFocus } from '@shelamkoff/rector-model/plugins/shared/retainControlFocus.js'
import { getRichTextPlainText } from '@shelamkoff/rector-model/shared/richTextOperations.js'
import { createTextSelectionSlice } from '@shelamkoff/rector-model/plugins/shared/textSelectionSlice.js'
import { createTextClipboardSlice } from '@shelamkoff/rector-model/plugins/shared/textClipboardSlice.js'
import {
  applyLocalPollVote,
  confirmsPollVote,
  normalizePollResults,
  reconcilePollSelection,
  togglePollSelection,
  shouldAcceptPollRevision,
} from '@shelamkoff/rector-model/shared/pollData.js'

import { createPollView, POLL_ICON } from './view.js'

const editorStyles=new URL('./poll.css?no-inline', import.meta.url).href

/**
 * @typedef {import('../../shared/pollData').PollResults} PollResults
 * @typedef {Object} PollDataSource
 * @property {(context:{pollId:string,signal:AbortSignal})=>Promise<PollResults>} load Load the latest results for a poll.
 * @property {(context:{pollId:string,optionIds:string[],revision?:string,signal:AbortSignal})=>Promise<PollResults>} vote Submit a vote and return the resulting poll state.
 * @property {(context:{pollId:string,signal:AbortSignal,onUpdate(results:PollResults):void,onError(error:unknown):void})=>void|(()=>void)} [subscribe] Subscribe to live poll result updates; return an optional disposer.
 */

function setting(id, fallback, active, key = id) {
  return Object.freeze({ id, label: Object.freeze({ key, fallback }), active })
}

function canImport(payload) {
  return payload?.kind === 'rich-text' && typeof payload.data?.text === 'string'
}

/**
 * Create an immutable Poll block definition with optional remote loading, voting, and live result subscription.
 * @param {{allowVoting?:boolean,dataSource?:PollDataSource,onError?:(error:unknown)=>void|Promise<void>,maxVoters?:number,compareRevisions?:(next:string,current:string)=>number,injectStyles?:boolean,css?:string}} [config]
 * @returns {import('@shelamkoff/rector-model/plugin-kit/types').BlockPluginDefinition<any>}
 */
export function createPollPlugin(config={}){
  if(!config||typeof config!=='object'||Array.isArray(config))throw new TypeError('Poll configuration must be an object')
  const captured={...config}
  const snapshot=Object.freeze({...captured,dataSource:captured.dataSource
    ? snapshotConfigMethods(captured.dataSource,['load','vote','subscribe']) : captured.dataSource})
  const allowVoting=snapshot.allowVoting===true
  const maxVoters=Number.isFinite(snapshot.maxVoters)?Math.max(0,Math.floor(Number(snapshot.maxVoters))):50

  function withOptions(data, options) {
    const next = { ...data, options }
    const results = data.initialResults
    if (!results) return next

    const ids = optionIdsOf(next)
    const updated = normalizePollResults(results, ids, results.voters?.length, data.type)
    // Only the last removed choice withdraws a local ballot. Remote totals
    // are owned by the provider, even when the author edits the options.
    if (!snapshot.dataSource && results.currentUserVote?.length && !updated.currentUserVote?.length) {
      updated.total = Math.max(0, updated.total - 1)
    }
    return { ...next, initialResults: updated }
  }

  const capabilities=Object.freeze({
    selectionSlice:createTextSelectionSlice(pollDataSchema),
    clipboard:createTextClipboardSlice(pollDataSchema),
    empty:Object.freeze({
      isEmpty:(data,context)=>isRichTextEmpty(data.question,context)&&data.options.every(option=>isRichTextEmpty(option.text,context)),
    }),
    shortcuts:Object.freeze(/** @type {import('@shelamkoff/rector-model/plugin-kit/types').ShortcutCapability<any>} */ ({
      handle(input,data,context){
        const { key, fieldKey } = input
        const question = fieldKey === 'question'
        if (!question && !fieldKey.startsWith('option:')) return null
        const enter = key === 'Enter' && !input.shiftKey
        if (question && enter) {
          return { kind: 'focus', target: { fieldKey: 'option:' + data.options[0].id, offset: 'start' } }
        }
        if (!question && (enter || (key === 'Backspace' && data.options.length > 2))) {
          const index = data.options.findIndex(option => 'option:' + option.id === fieldKey)
          if (enter) {
            if (index < 0) return null
            const option = { id: context.createId('option'), text: '' }
            const options = [...data.options.slice(0, index + 1), option, ...data.options.slice(index + 1)]
            return { kind: 'update', data: withOptions(data, options), focus: { fieldKey: 'option:' + option.id, offset: 'start' } }
          }
          if (index >= 0 && isRichTextEmpty(data.options[index].text, context)) {
            const next = data.options[index === 0 ? 1 : index - 1]
            const target = 'option:' + next.id
            return {
              kind: 'update', data: withOptions(data, data.options.filter((_, i) => i !== index)),
              focus: { fieldKey: target, offset: context.fieldLength(target) },
            }
          }
        }
        return ['Enter', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown'].includes(key) ? { kind: 'native' } : null
      },
    })),
    conversion:Object.freeze({
      selectionMode:'single',
      export:data=>({kind:'rich-text',data:{text:[data.question,...data.options.map(option=>option.text)].filter(Boolean).join('<br>')}}),
      canImport,
      import(payload){
        if(!canImport(payload))throw new TypeError('Poll can only import rich-text payloads')
        const data=pollDataSchema.createDefault()
        return {...data,question:payload.data.text}
      },
    }),
    settings:Object.freeze({
      presentation:/** @type {'plugin'} */('plugin'),
      kind:/** @type {'actions'} */('actions'),
      actions(data){
        return [
          setting('single', 'Single choice', data.type === 'single'),
          setting('multiple', 'Multiple choice', data.type === 'multiple'),
          setting('results-always', 'Always show results', data.resultsMode === 'always', 'resultsAlways'),
          setting('results-afterVote', 'Show after vote', data.resultsMode === 'afterVote', 'resultsAfterVote'),
          setting('results-hidden', 'Hide results', data.resultsMode === 'hidden', 'resultsHidden'),
          Object.freeze({ id: 'sort', label: Object.freeze({ key: 'sort', fallback: 'Sort' }) }),
        ]
      },
      apply(data,actionId,context=undefined){
        if(actionId==='sort'){
          const ownerDocument=context?.ownerDocument??globalThis.document
          const options=data.options.map(option=>{
            const label=context?.getFieldText?.('option:'+option.id)??(ownerDocument
              ?getRichTextPlainText(option.text,undefined,ownerDocument,id=>'{{'+id+'}}')
              :option.text)
            return {option,label:label.trim()}
          })
          options.sort((a,b)=>a.label.localeCompare(b.label))
          return {...data,options:options.map(({option})=>option)}
        }
        if(actionId==='single'||actionId==='multiple'){
          const next={...data,type:actionId}
          const previous=data.initialResults?.currentUserVote??[]
          if(actionId==='single'&&previous.length>1&&!snapshot.dataSource){
            next.initialResults=applyLocalPollVote(data.initialResults,previous,previous.slice(0,1),optionIdsOf(data))
          }
          return next
        }
        if(actionId.startsWith('results-')){
          const mode=actionId.slice(8)
          if(mode==='always'||mode==='afterVote'||mode==='hidden')return {...data,resultsMode:mode}
        }
        throw new RangeError('Unknown poll setting: '+actionId)
      },
    }),
  })

  return Object.freeze({
    type:'poll',
    label:Object.freeze({key:'title',fallback:'Poll'}),
    icon:POLL_ICON,
    styles: collectDefinitionStyles(snapshot, [editorStyles]),
    schema:pollDataSchema,
    capabilities,
    setup(runtimeContext){
      let destroyed=false
      return {
        create(initial,context){
          if(destroyed)throw new Error('Poll runtime is destroyed')
          return createPollBlock(initial, context, runtimeContext, {
            snapshot, capabilities, allowVoting, maxVoters, withOptions, isDestroyed: () => destroyed,
          })
        },
        destroy(){destroyed=true},
      }
    },
  })
}

function readPollFields(wrapper, data) {
  const question=wrapper.querySelector('.oe-poll__question')
  const fields = new Map()
  for (const field of wrapper.querySelectorAll('.oe-poll__option-text')) {
    const id = field.dataset.optionId
    if (!fields.has(id)) fields.set(id, field)
  }
  const copy = cloneData(data)
  copy.question = question?.innerHTML ?? data.question
  for (const option of copy.options) {
    const field = fields.get(option.id)
    if (field) option.text = field.innerHTML
  }
  return copy
}

function optionIdsOf(data) {
  return data.options.map(option => option.id)
}

// The schema orders vote counts to match the editor. Reordering those counts
// alone is not a new server snapshot and must not overwrite an unsent ballot.
/** @param {PollResults | undefined} before @param {PollResults | undefined} after */
function sameInitialResults(before, after) {
  if (!before || !after) return before === after
  const { options: previous, ...oldResults } = before
  const { options: current, ...newResults } = after
  if (previous.length !== current.length || !equalJsonValue(oldResults, newResults)) return false
  const votes = new Map(previous.map(option => [option.id, option.votes]))
  return current.every(option => votes.get(option.id) === option.votes)
}

// The subscription and the initial load share a lifetime. An accepted
// notification supersedes the load, including its eventual error.
function startPollFeed(source, signal, active, handlers) {
  const { pollId, acceptResults, finishLoad, report, setDisposer } = handlers
  let superseded = false
  const pending = () => active() && !superseded
  const onError = error => { if (active()) report(error) }
  if (source.subscribe) {
    try {
      const stop = synchronousResult(source.subscribe({
        pollId: pollId(), signal,
        onUpdate(results) {
          if (!active()) return
          try {
            if (!acceptResults(results)) return
            superseded = true
            finishLoad()
          } catch (error) { report(error) }
        },
        onError,
      }))
      if (typeof stop === 'function') {
        // subscribe() can synchronously retire its own connection.
        if (active()) setDisposer(stop)
        else disposeFeed(stop, report)
      }
    } catch (error) { onError(error) }
  }
  let failure
  void Promise.resolve().then(() => {
    if (pending()) return source.load({ pollId: pollId(), signal })
  }).then(results => {
    if (results !== undefined && pending()) acceptResults(results)
  }).catch(error => {
    if (pending()) failure = { error }
  }).finally(() => {
    if (pending()) finishLoad(failure)
  })
}

function disposeFeed(stop, onError) {
  if (typeof stop !== 'function') return
  try { synchronousResult(stop()) } catch (error) { onError(error) }
}

function createPollProjection(context, wrapper, isDead, render) {
  let projectingRuntime = false
  let runtimeProjectionPending = false
  return () => {
    // Removing a focused control can synchronously publish a new
    // result through the host's blur listener. Finish the owned view
    // before rebuilding it again.
    if (projectingRuntime) {
      runtimeProjectionPending = true
      return
    }
    projectingRuntime = true
    try{
      do {
        runtimeProjectionPending = false
        // Native source projections may commit without calling update().
        const next = cloneData(context.getData())
        retainControlFocus(wrapper, () => render(next))
      } while (runtimeProjectionPending && !isDead() && !context.signal.aborted)
    } finally {
      projectingRuntime = false
    }
  }
}

function bindAbort(controller, signal) {
  signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true, signal: controller.signal })
}

function createPollBlock(initial, context, runtimeContext, settings) {
  const { snapshot, capabilities, allowVoting, maxVoters, isDestroyed } = settings
  const { ownerDocument: document } = context
  let data=cloneData(initial)
  let readOnly=context.isReadOnly()
  let dead=false
  const canAuthor = () => !isDestroyed() && !readOnly && !dead && !context.signal.aborted && !context.isReadOnly()
  let runtime=normalizePollResults(data.initialResults,optionIdsOf(data),maxVoters,data.type)
  let selected=new Set(runtime.currentUserVote??[])
  let hasPendingSelection=false
  let hasVoted = selected.size > 0
  let loading=false
  let loadFailed=false
  /** @type {string[] | null} */
  let failedVote=null
  let submitting=false
  let controller=null
  let voteController=null
  let unsubscribe=null
  let connectionVersion=0
  const createController = () => new (document.defaultView?.AbortController ?? AbortController)()
  const view = createPollView(runtimeContext, context, {
    allowVoting, capabilities, canAuthor,
    toggleSelection, submitVote, withOptions: settings.withOptions,
  })
  const { wrapper } = view

  const observeError=error=>{
    if (snapshot.onError) invokeObserver(() => snapshot.onError(error))
    else reportWarning('[Poll] Runtime operation failed', error)
  }

  const report=(error,repaint=true,optionIds=null)=>{
    if(!dead){
      if(optionIds)failedVote=optionIds
      else loadFailed=true
      if(repaint){
        try{projectRuntime()}
        catch(presentationError){
          error=new AggregateError([error,presentationError],'Poll failure presentation failed',{cause:error})
        }
      }
    }
    observeError(error)
  }

  /** @param {unknown} next @param {string[]} [submitted] */
  const acceptResults=(next,submitted)=>{
    const previous=runtime
    const version=connectionVersion
    const connection=controller
    const active=()=>runtime===previous&&!isDestroyed()&&!dead&&!context.signal.aborted
      &&version===connectionVersion&&controller===connection&&!connection?.signal.aborted
    let normalized,accepted
    try{
      normalized=normalizePollResults(next,optionIdsOf(data),maxVoters,data.type)
      if(!active())return false
      accepted=shouldAcceptPollRevision(normalized.revision,previous.revision,snapshot.compareRevisions)
    }catch(error){
      // Capturing provider values and comparing revisions can deliver a
      // newer snapshot or retire the connection. Its predecessor no
      // longer owns either the result or a failure notification.
      if(!active())return false
      throw error
    }
    if(!active())return false
    if(submitted){hasVoted=true;hasPendingSelection=false;failedVote=null}
    if(!accepted)return false
    loadFailed=false
    const ballot = reconcilePollSelection({
      selected, selectionPending: hasPendingSelection, submitting, failedVote, hasVoted,
    }, normalized, submitted)
    runtime = normalized
    selected = ballot.selected
    hasPendingSelection = ballot.selectionPending
    failedVote = ballot.failedVote
    hasVoted = ballot.hasVoted
    return true
  }

  const project = (preserveFields = false) => {
    const visible = data.resultsMode === 'always' || (data.resultsMode === 'afterVote' && hasVoted)
    view.project({
      data, runtime, selected, readOnly, loading, submitting, loadFailed, failedVote,
      showResults: visible && !loading,
    }, preserveFields)
  }

  const projectRuntime = createPollProjection(context, wrapper, () => dead, next => {
    data = next
    project(true)
  })

  const refreshRuntime=()=>{
    try{projectRuntime();return true}
    catch(error){report(error,false);return false}
  }

  const disconnect=()=>{
    const connection=controller
    const vote=voteController
    const dispose=unsubscribe
    controller=null
    voteController=null
    unsubscribe=null
    connection?.abort()
    vote?.abort()
    disposeFeed(dispose, observeError)
  }

  const connect = () => {
    const version = ++connectionVersion
    disconnect()
    if (dead || context.signal.aborted || version !== connectionVersion) return
    submitting = false
    loading = false
    loadFailed = false
    failedVote = null
    if (!snapshot.dataSource || !data.pollId) return
    const connection = createController()
    controller = connection
    bindAbort(connection, context.signal)
    loading = true
    projectRuntime()
    const active = () => !dead && !connection.signal.aborted && version === connectionVersion
    if (!active()) return
    startPollFeed(snapshot.dataSource, connection.signal, active, {
      pollId: () => data.pollId,
      acceptResults, report,
      setDisposer(stop) { unsubscribe = stop },
      finishLoad(failure = null) {
        loading = false
        if (failure) report(failure.error)
        else refreshRuntime()
      },
    })
  }

  function toggleSelection(optionId) {
    if(submitting||!canAuthor())return
    const next = togglePollSelection(data.type, selected, optionId, runtime.currentUserVote)
    selected = next.selected
    hasPendingSelection = next.selectionPending
    refreshRuntime()
  }

  const finishVote = (ballot, optionIds, failure) => {
    if (!failure) return refreshRuntime()
    if (runtime !== ballot && confirmsPollVote(optionIds, runtime.currentUserVote)) {
      // The subscription confirmed this ballot before the request failed.
      failedVote = null
      hasPendingSelection = false
      refreshRuntime()
      observeError(failure.error)
    } else {
      // Live results may have changed the visible selection during submission.
      selected = new Set(optionIds)
      hasPendingSelection = true
      report(failure.error, true, optionIds)
    }
  }

  async function submitVote() {
    if(submitting||selected.size===0||!canAuthor())return
    const optionIds=[...selected]
    if(snapshot.dataSource&&!data.pollId){
      report(new Error('Poll dataSource requires a non-empty pollId'),true,optionIds)
      return
    }
    if(!snapshot.dataSource){
      // The visible results may omit voter details beyond maxVoters.
      // Commit against the full document and let update() cap the view.
      retainControlFocus(wrapper, () => {
        context.updateData(current => {
          const previous = current.initialResults
          const initialResults = applyLocalPollVote(
            previous, previous?.currentUserVote ?? [], optionIds, optionIdsOf(current),
          )
          return { ...current, initialResults }
        })
        projectRuntime()
      })
      return
    }
    const pollId=data.pollId
    const ballot=runtime
    const revision=ballot.revision
    const needsConnection=!controller||controller.signal.aborted
    const expectedVersion=connectionVersion+(needsConnection?1:0)
    if(needsConnection)connect()
    if(!canAuthor()||submitting||!controller||controller.signal.aborted
      ||connectionVersion!==expectedVersion||data.pollId!==pollId)return
    const connection=controller
    const pendingVote = createController()
    voteController=pendingVote
    const ownsVote=()=>!isDestroyed()&&!dead&&!context.signal.aborted&&!pendingVote.signal.aborted
      &&voteController===pendingVote&&controller===connection&&!connection.signal.aborted
      &&connectionVersion===expectedVersion&&data.pollId===pollId
    bindAbort(pendingVote, context.signal)
    submitting=true
    // The canonical read and repaint can retire this ballot before
    // the provider is invoked. Never send its selection to a new poll.
    if(!refreshRuntime()||!canAuthor()||!ownsVote()){
      if(voteController===pendingVote){
        submitting=false
        voteController=null
      }
      pendingVote.abort()
      return
    }
    let voteFailure
    try{
      const results=await snapshot.dataSource.vote({
        pollId,
        optionIds:[...optionIds],
        revision,
        signal:pendingVote.signal,
      })
      if(ownsVote())acceptResults(results,optionIds)
    }catch(error){
      if(ownsVote())voteFailure={error}
    }finally{
      if(voteController===pendingVote){
        const current=ownsVote()
        voteController=null
        submitting=false
        if (current) finishVote(ballot, optionIds, voteFailure)
      }
      pendingVote.abort()
    }
  }

  project()
  connect()

  return {
    element:wrapper,
    read: () => readPollFields(wrapper, data),
    update(next){
      const identityChanged=next.pollId!==data.pollId
      const optionIds = optionIdsOf(next)
      const allowed = new Set(optionIds)
      const optionsChanged = optionIds.length !== data.options.length || data.options.some(option => !allowed.has(option.id))
      const reconnect = identityChanged || next.type !== data.type || optionsChanged
      const resetResults = identityChanged || !sameInitialResults(data.initialResults, next.initialResults)
      data=cloneData(next)
      // Author edits retain acknowledged results. A changed poll identity
      // or explicit seed replacement starts an independent result state.
      runtime = normalizePollResults(resetResults ? data.initialResults : runtime, optionIds, maxVoters, data.type)
      // A click is pending until Vote, so author-only updates must
      // preserve that local choice. A new poll identity or explicit
      // initialResults replacement is authoritative and resets it.
      if (resetResults) {
        selected = new Set(runtime.currentUserVote ?? [])
        hasPendingSelection = false
        hasVoted = selected.size > 0
      } else {
        const pending = [...selected].filter(id => allowed.has(id))
        selected = new Set(data.type === 'single' ? pending.slice(0, 1) : pending)
        hasVoted ||= (runtime.currentUserVote?.length ?? 0) > 0
      }
      if(reconnect)connect()
      project()
    },
    editableFields: () => view.editableFields(data),
    afterProjection: view.afterProjection,
    setReadOnly(value){
      readOnly=value
      data=cloneData(context.getData())
      project()
    },
    focus(){if(!dead&&!readOnly)(wrapper.querySelector('.oe-poll__question'))?.focus()},
    destroy(){
      if(dead)return
      dead=true
      view.destroy()
      connectionVersion++
      disconnect()
    },
  }
}

function cloneData(data){
  const copy={
    question:data.question,
    type:data.type,
    options:data.options.map(option=>({...option})),
    resultsMode:data.resultsMode,
  }
  if(data.pollId)copy.pollId=data.pollId
  if (data.initialResults) copy.initialResults = JSON.parse(JSON.stringify(data.initialResults))
  return copy
}
