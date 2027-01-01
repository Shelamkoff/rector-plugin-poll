// @ts-check
import { mediaLabel } from '@shelamkoff/rector-model/shared/mediaLabel.js'
import { createSvgIcon } from '@shelamkoff/rector-model/shared/editorIcons.js'
import { MEDIA_ICON_TRASH } from '@shelamkoff/rector-model/plugins/shared/mediaActionIcons.js'
import { pollDataSchema } from '@shelamkoff/rector-model/shared/blockSchemas/poll.js'
import { retainControlFocus } from '@shelamkoff/rector-model/plugins/shared/retainControlFocus.js'
import { sanitizeHtml, setSanitizedHtml, setTrustedHtml } from '@shelamkoff/rector-model/shared/sanitize/sanitizeHtml.js'
import { setSafeUrlAttribute } from '@shelamkoff/rector-model/shared/sanitize/sanitizeUrl.js'

const ADD_ICON=createSvgIcon('<path d="M12 5v14M5 12h14"/>',14)
const TYPE_ICON=createSvgIcon('<circle cx="7" cy="7" r="2"/><circle cx="7" cy="17" r="2"/><path d="M12 7h8m-8 10h8"/>',14)
const SORT_ICON=createSvgIcon('<path d="M6 4v16m-3-3 3 3 3-3m3-12h8m-8 5h6m-6 5h4"/>',14)

export const POLL_ICON = createSvgIcon('<path d="M3 3v18h18"/><path d="M7 16v-4"/><path d="M12 16v-8"/><path d="M17 16V5"/>')

function pollElement(document, name, tag = 'div') {
  const element = document.createElement(tag)
  element.className = 'oe-poll__' + name
  return element
}

function iconButton(document, className, icon) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  setTrustedHtml(button, icon)
  button.querySelector('svg')?.setAttribute('aria-hidden', 'true')
  return button
}

function updateChoice(button, selected, disabled) {
  const active = selected.has(button.dataset.optionId)
  button.setAttribute('aria-pressed', String(active))
  button.classList.toggle('oe-poll__option-marker--selected', active)
  button.disabled = disabled
}

function renderVoters(body, runtime, runtimeContext) {
  const document = body.ownerDocument
  const section = pollElement(document, 'voters')
  section.setAttribute('data-oe-clipboard-ignore','')
  const heading = pollElement(document, 'voters-title')
  heading.textContent=runtimeContext.t('voters','Voters')+': '+(runtime.votersTotal??runtime.voters.length)
  section.appendChild(heading)
  const list=document.createElement('ul')
  for(const voter of runtime.voters){
    const item=document.createElement('li')
    if(voter.avatar){
      const avatar=document.createElement('img')
      setSafeUrlAttribute(avatar,'src',voter.avatar,'media')
      avatar.alt=''
      avatar.width=24
      avatar.height=24
      item.appendChild(avatar)
    }
    const name=document.createElement('span')
    name.textContent=voter.name||runtimeContext.t('anonymousVoter','Anonymous voter')
    item.appendChild(name)
    list.appendChild(item)
  }
  section.appendChild(list)
  body.appendChild(section)
}

function renderActions(wrapper, data, context, runtimeContext, handlers, runtimeSignal) {
  const { capabilities, canAuthor, withOptions } = handlers
  const document = wrapper.ownerDocument
  const actions = pollElement(document, 'actions oe-plugin-controls')
  const add = iconButton(document, 'oe-poll__add oe-poll__option-add oe-plugin-action', ADD_ICON)
  add.append(' ',runtimeContext.t('addOption','Add option'))
  add.addEventListener('click',()=>{
    if(!canAuthor())return
    const id=context.createId('option')
    retainControlFocus(wrapper,()=>context.updateData(current => withOptions(current, [...current.options, { id, text: '' }])))
  },{signal:runtimeSignal})
  actions.appendChild(add)

  const actionButton=(id,label,icon,operation)=>{
    const button = iconButton(document, 'oe-poll__action-btn oe-plugin-action', icon)
    if (id === 'reset') button.classList.add('oe-plugin-action--danger', 'oe-action-btn--icon')
    button.dataset.pollAction = id
    if(id==='reset')button.setAttribute('aria-label',label)
    else button.append(' ',label)
    button.addEventListener('mousedown',event=>event.preventDefault(),{signal:runtimeSignal})
    button.addEventListener('click',()=>{
      if(!canAuthor())return
      wrapper.focus({preventScroll:true})
      retainControlFocus(wrapper,()=>context.updateData(operation))
    },{signal:runtimeSignal})
    actions.appendChild(button)
  }
  actionButton('type',runtimeContext.t(data.type==='single'?'single':'multiple','Choice type'),TYPE_ICON,current=>capabilities.settings.apply(current,current.type==='single'?'multiple':'single'))
  const resultsKey=data.resultsMode==='always'?'resultsAlways':data.resultsMode==='afterVote'?'resultsAfterVote':'resultsHidden'
  actionButton('results',runtimeContext.t(resultsKey,'Results'),POLL_ICON,current=>{
    const modes=['always','afterVote','hidden']
    return capabilities.settings.apply(current,'results-'+modes[(modes.indexOf(current.resultsMode)+1)%modes.length])
  })
  actionButton('sort',runtimeContext.t('sort','Sort'),SORT_ICON,current=>capabilities.settings.apply(current,'sort',context))
  actionButton('reset',runtimeContext.t('delete','Delete'),MEDIA_ICON_TRASH,()=>pollDataSchema.createDefault())
  wrapper.appendChild(actions)
}

/** Author fields survive live result updates. Runtime controls use a shorter lifetime. */
export function createPollView(runtimeContext, context, handlers) {
  const { allowVoting, toggleSelection, submitVote, withOptions } = handlers
  let dead = false
  const document=context.ownerDocument
  const wrapper=document.createElement('div')
  wrapper.className='oe-poll'
  wrapper.contentEditable='false'
  wrapper.tabIndex=-1
  const body = pollElement(document, 'body')
  wrapper.appendChild(body)

  // Authoring markers can survive a runtime-only projection, but the
  // submit/actions surface is regenerated on every projection.
  const ViewAbortController=document.defaultView?.AbortController??AbortController
  const optionPlaceholder=runtimeContext.t('optionPlaceholder','Option')
  const selectOptionLabel=runtimeContext.t('selectOption','Select option')
  let authorViewController=null
  let runtimeViewController=null
  /** @type {Map<string,{field:HTMLElement,choice:HTMLElement,placeholder:string,row:HTMLElement,list:HTMLElement,completedHtml:string|null}>} */
  const optionViews=new Map()
  /** @type {Map<string,{label:HTMLElement,row:HTMLElement,results:HTMLElement}>} */
  const resultViews=new Map()
  const ownsOption=view=>view&&!dead&&!context.signal.aborted
    &&view.field.parentNode===view.row&&view.row.parentNode===view.list&&view.list.parentNode===body&&body.parentNode===wrapper
  const ownsResult=view=>view&&!dead&&!context.signal.aborted
    &&view.label.parentNode===view.row&&view.row.parentNode===view.results&&view.results.parentNode===body&&body.parentNode===wrapper
  const completeResult=id=>{
    const source=optionViews.get(id),target=resultViews.get(id)
    if(!source||source.completedHtml===null||!ownsOption(source)||!ownsResult(target))return
    setSanitizedHtml(target.label,source.completedHtml)
  }
  const abortViews = () => {
    authorViewController?.abort()
    runtimeViewController?.abort()
  }
  context.signal.addEventListener('abort', abortViews, { once: true })

  function renderFields({ data, readOnly, loading, submitting, selected }) {
    optionViews.clear()
    authorViewController?.abort()
    authorViewController=new ViewAbortController()
    const authorSignal=authorViewController.signal
    body.replaceChildren()

    const question = pollElement(document, 'question')
    question.contentEditable=readOnly?'false':'true'
    question.dataset.placeholder=runtimeContext.t('questionPlaceholder','Ask a question...')
    setSanitizedHtml(question,data.question)
    question.setAttribute('data-oe-document-input','text')
    body.appendChild(question)

    const list = pollElement(document, 'options')

    data.options.forEach((option,index)=>{
      const placeholder=optionPlaceholder+' '+(index+1)
      const row = pollElement(document, 'option')
      row.dataset.optionId=option.id

      const choice=document.createElement(allowVoting?'button':'span')
      choice.className='oe-poll__option-marker oe-poll__option-marker--'+data.type
      if(allowVoting){
        const button=/** @type {HTMLButtonElement} */ (choice)
        button.type='button'
        button.classList.add('oe-poll__choice')
        button.dataset.optionId=option.id
        updateChoice(button, selected, readOnly || loading || submitting)
        button.setAttribute('aria-label',selectOptionLabel+': '+placeholder)
        button.addEventListener('click',()=>toggleSelection(option.id),{signal:authorSignal})
      }else choice.setAttribute('aria-hidden','true')

      const text = pollElement(document, 'option-text')
      text.contentEditable=readOnly?'false':'true'
      setSanitizedHtml(text,option.text)
      text.dataset.optionId=option.id
      text.dataset.placeholder=placeholder
      text.setAttribute('data-oe-document-input','text')
      row.append(choice,text)

      if(!readOnly){
        const remove = iconButton(document,
          'oe-poll__remove oe-poll__option-remove oe-plugin-action oe-plugin-action--danger oe-action-btn--icon',
          MEDIA_ICON_TRASH)
        remove.setAttribute('aria-label',runtimeContext.t('removeOption','Remove option'))
        remove.disabled=data.options.length<=2
        remove.addEventListener('click',()=>{
          if(data.options.length<=2)return
          retainControlFocus(wrapper,()=>context.updateData(current => withOptions(current, current.options.filter(item => item.id !== option.id))))
        },{signal:authorSignal})
        row.appendChild(remove)
      }

      list.appendChild(row)
      optionViews.set(option.id,{field:text,choice,placeholder,row,list,completedHtml:null})
    })
    body.appendChild(list)
  }

  function renderResults(data, runtime, keepFields) {
    const byId=new Map(runtime.options.map(option=>[option.id,option.votes]))
    const total=Math.max(0,runtime.total||0)
    const results = pollElement(document, 'results')
    results.setAttribute('data-oe-clipboard-ignore','')
    for(const option of data.options){
      const row = pollElement(document, 'result-row')
      const label = pollElement(document, 'result-label', 'span')
      setSanitizedHtml(label,option.text||'—')
      const bar = pollElement(document, 'result-bar')
      const fill = pollElement(document, 'result-fill')
      const votes=byId.get(option.id)??0
      const percent = (total > 0 ? Math.round(votes / total * 100) : 0) + '%'
      fill.style.width = percent
      bar.appendChild(fill)
      const pct = pollElement(document, 'pct oe-poll__result-pct', 'span')
      pct.textContent = percent
      row.append(label,bar,pct)
      results.appendChild(row)
      resultViews.set(option.id,{label,row,results})
    }
    body.appendChild(results)
    // Runtime-only result updates preserve already-completed author
    // fields and therefore do not request another core projection.
    if(keepFields)for(const option of data.options)completeResult(option.id)
    if (runtime.voters?.length) renderVoters(body, runtime, runtimeContext)
  }

  function project(state, preserveFields) {
    const { data, runtime, selected, readOnly, loading, submitting, loadFailed, failedVote } = state
    wrapper.querySelector(':scope > .oe-poll__actions')?.remove()
    const question=wrapper.querySelector('.oe-poll__question')
    const list=wrapper.querySelector('.oe-poll__options')
    const rows=list?[...list.querySelectorAll('.oe-poll__option')]:[]
    const keepFields=preserveFields&&question&&list&&rows.length===data.options.length
      &&rows.every((row,index)=>row.getAttribute('data-option-id')===data.options[index].id)
    runtimeViewController?.abort()
    runtimeViewController=new ViewAbortController()
    const runtimeSignal=runtimeViewController.signal
    resultViews.clear()
    if(keepFields){
      for(const child of [...body.children])if(child!==question&&child!==list)child.remove()
      if(allowVoting)for(const row of rows){
        const choice=/** @type {HTMLButtonElement} */(row.querySelector('.oe-poll__option-marker'))
        updateChoice(choice, selected, readOnly || loading || submitting)
      }
    }else{
      renderFields(state)
    }
    if (state.showResults) renderResults(data, runtime, keepFields)
    if(allowVoting){
      const submit=document.createElement('button')
      submit.type='button'
      submit.className='oe-poll__submit'
      submit.disabled=readOnly||loading||submitting||selected.size===0
      submit.textContent=submitting?runtimeContext.t('submitting','Submitting…'):runtimeContext.t('vote','Vote')
      submit.addEventListener('click',()=>void submitVote(),{signal:runtimeSignal})
      body.appendChild(submit)
    }

    if (!readOnly) renderActions(wrapper, data, context, runtimeContext, handlers, runtimeSignal)

    if(loading||submitting||loadFailed||failedVote){
      const status=document.createElement('div')
      const errorVisible=!loading&&!submitting
      status.className='oe-poll__status'+(errorVisible?' oe-poll__status--error':'')
      status.setAttribute('data-oe-clipboard-ignore','')
      status.setAttribute('role',errorVisible?'alert':'status')
      status.textContent=loading?runtimeContext.t('loading','Loading...')
        :submitting?runtimeContext.t('submitting','Submitting...')
          :failedVote?runtimeContext.t('voteError','Could not submit your vote')
            :runtimeContext.t('loadError','Could not load poll results')
      body.appendChild(status)
    }
  }

  return {
    wrapper,
    project,
    editableFields:data=>Object.freeze([
      Object.freeze({key:'question',element:/** @type {HTMLElement} */(wrapper.querySelector('.oe-poll__question')),mode:/** @type {'rich-text'} */('rich-text')}),
      ...data.options.flatMap(option=>{
        const view=optionViews.get(option.id)
        return view&&ownsOption(view)?[Object.freeze({key:'option:'+option.id,element:view.field,mode:/** @type {'rich-text'} */('rich-text')})]:[]
      }),
    ]),
    afterProjection(field){
      if(field.mode!=='rich-text'||!field.key.startsWith('option:'))return
      const id=field.key.slice('option:'.length),view=optionViews.get(id)
      if(!view||view.field!==field.element||!ownsOption(view))return
      const target=resultViews.get(id)
      const container=document.createElement('div')
      const append=(parent,destination)=>{
        for(const node of parent.childNodes){
          if(node.nodeType===3){destination.appendChild(document.createTextNode(node.textContent??''));continue}
          if(node.nodeType!==1)continue
          const element=/** @type {Element} */(node)
          // Auxiliary labels retain author marks, but never acquire a
          // second widget occurrence or interpret its private payload.
          if(element.hasAttribute('data-inline-plugin')){
            destination.appendChild(document.createTextNode(element.textContent??''))
            continue
          }
          if(element.matches('button,input,textarea,select,[contenteditable],[data-oe-caret-padding]'))continue
          const copy=element.cloneNode(false)
          append(element,copy)
          destination.appendChild(copy)
        }
      }
      append(view.field,container)
      const html=sanitizeHtml(container.innerHTML||'—',document)
      if(optionViews.get(id)!==view||!ownsOption(view))return
      // Provider-only refreshes reuse this completed value; they do
      // not admit arbitrary author DOM between core completions.
      view.completedHtml=html
      if(allowVoting&&view.choice.parentNode===view.row){
        const label=mediaLabel(container).trim()||view.placeholder
        view.choice.setAttribute('aria-label',selectOptionLabel+': '+label)
      }
      if(resultViews.get(id)===target&&ownsResult(target))completeResult(id)
    },
    destroy() {
      dead = true
      optionViews.clear()
      resultViews.clear()
      abortViews()
    },
  }
}
