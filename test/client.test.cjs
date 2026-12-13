/**
 * dsh-agent-notify — client bundle behavior tests (jsdom).
 *
 * Loads lib/client.js inside a jsdom window, captures the __ModuleLoader__
 * handoff, materializes the factory with a fake require (real React), applies
 * the plugin against a controllable sessions-list double, and asserts
 * system-notification / sound / settings-section behavior.
 *
 * All notices go through the Notification API — there are no in-page cards,
 * and the settings page registers into the official `settings.section` slot.
 */
'use strict'
const { JSDOM } = require('jsdom')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const React = require('react')

const bundleSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'client.js'), 'utf8')
const SETTINGS_KEY = 'dsh.agentNotify.settings.v3'

let pass = 0
let fail = 0

function check(name, cond, extra) {
  if (cond) {
    pass++
    console.log('  ok  ' + name)
  } else {
    fail++
    console.error('  FAIL ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''))
  }
}

function makeListStore() {
  const listeners = new Set()
  let snapshot = { phase: 'loading', ids: [], byId: {}, current: undefined }
  return {
    getSnapshot: () => snapshot,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    _set(next) {
      snapshot = next
      for (const fn of Array.from(listeners)) fn()
    },
  }
}

function makeStatusStore() {
  const listeners = new Set()
  let snapshot = new Map()
  return {
    getSnapshot: () => snapshot,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    _set(next) {
      snapshot = new Map(next)
      for (const fn of Array.from(listeners)) fn()
    },
  }
}

function makeCtx() {
  const list = makeListStore()
  const status = makeStatusStore()
  const opens = []
  const sessions = { list, binding: () => undefined }
  const registered = []
  const slots = {
    inject: (name, callback) => callback(),
    register: (options, component) => {
      registered.push({ options, component })
      return () => {}
    },
  }
  const effects = []
  const eventHandlers = {}
  const ctx = {
    sessions,
    uiSession: { sessionStatus: status },
    uiWorkspace: { openSession: (id) => { opens.push(id) } },
    slots,
    effect: (cb) => {
      effects.push(cb)
      return () => {}
    },
    on: (evt, fn) => {
      ;(eventHandlers[evt] = eventHandlers[evt] || []).push(fn)
      return () => {}
    },
  }
  ctx._effects = effects
  ctx._eventHandlers = eventHandlers
  ctx._opens = opens
  ctx._registered = registered
  ctx._status = status
  return ctx
}

/** Load the bundle in a fresh jsdom window; returns harness handles. */
function loadBundle(opts = {}) {
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  })
  const { window } = dom
  // Optional pre-seeded settings (written before the bundle reads them).
  if (opts.preseed) {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(opts.preseed))
  }
  let captured = null
  window.__ModuleLoader__ = { load: (bundle) => { captured = bundle } }
  vm.runInContext(bundleSrc, dom.getInternalVMContext())
  if (captured === null) throw new Error('bundle did not register via __ModuleLoader__.load')
  // jsdom does not implement window.focus(); stub it to keep stderr clean.
  window.focus = () => {}

  // Fake Notification API: records instances; permission is mutable per test.
  const notifications = []
  class FakeNotification {
    constructor(title, options) {
      this.title = title
      this.options = options
      this.onclick = null
      notifications.push(this)
    }
    close() {}
  }
  FakeNotification.permission = 'granted'
  FakeNotification.requestCalls = 0
  // Return a promise from the bundle's own realm (vm context) so promise
  // resolution follows the same microtask chain as in a real browser.
  FakeNotification.requestPermission = () => {
    FakeNotification.requestCalls++
    return window.Promise.resolve('granted').then((p) => {
      FakeNotification.permission = p
      return p
    })
  }
  window.Notification = FakeNotification

  const exportsObj = captured.factory((spec) => {
    if (spec === 'react') return React
    throw new Error('unexpected require: ' + spec)
  })

  return { window, dom, bundle: exportsObj, notifications }
}

/** Override the jsdom document.hidden read (page visibility). */
function setHidden(window, hidden) {
  Object.defineProperty(window.document, 'hidden', {
    configurable: true,
    get: () => hidden,
  })
}

/** Override the jsdom document.hasFocus() read (window focus). */
function setFocused(window, focused) {
  Object.defineProperty(window.document, 'hasFocus', {
    configurable: true,
    value: () => focused,
  })
}

/** Fresh harness: bundle + ctx, applied, baseline list ready. */
function harness(opts) {
  const h = loadBundle(opts)
  const ctx = makeCtx()
  h.bundle.apply(ctx)
  // Baseline: one session already running.
  ctx.sessions.list._set({
    phase: 'ready',
    ids: ['s1'],
    byId: {
      s1: { id: 's1', displayTitle: '会话一', running: true },
    },
    current: 's1',
  })
  ctx._status._set([['s1', statusOf(true)]])
  return { ...h, ctx }
}

const statusOf = (running, kind) => ({
  running,
  pendingInteraction: kind === undefined ? undefined : { key: 'k-' + kind, kind, sessionId: 's1' },
  completionUnread: false,
})

const settle = (ctx, id, extra = {}) => {
  ctx.sessions.list._set({
    phase: 'ready',
    ids: [id],
    byId: { [id]: { id, displayTitle: '会话一', running: false, ...extra } },
    current: id,
  })
  ctx._status._set([[id, statusOf(false)]])
}

// ---------------------------------------------------- scenario 0: declared injections
;(function declaresRequiredInjections() {
  console.log('scenario 0: client plugin declares every service it reads')
  const { bundle } = loadBundle()
  const inject = bundle.inject || []
  check('injects sessions', inject.includes('sessions'), inject)
  check('injects uiSession', inject.includes('uiSession'), inject)
  check('injects uiSession.sessionStatus', inject.includes('uiSession.sessionStatus'), inject)
  check('injects slots', inject.includes('slots'), inject)
  check('injects uiWorkspace', inject.includes('uiWorkspace'), inject)
})()

// ---------------------------------------------------------------- scenario 1: baseline
;(function baselineDoesNotNotify() {
  console.log('scenario 1: baseline does not notify')
  const { notifications } = harness()
  check('no system notification on baseline', notifications.length === 0)
})()

// ---------------------------------------------------------------- scenario 2: done
;(function runningToStoppedNotifies() {
  console.log('scenario 2: running -> stopped notifies done')
  const { window, ctx, notifications } = harness()
  settle(ctx, 's1')
  check('one system notification', notifications.length === 1)
  check('title is 任务完成', notifications[0].title === '任务完成')
  check('body mentions session title', notifications[0].options.body.includes('会话一'))
  check('no tag (fresh bubble every time)', notifications[0].options.tag === undefined)
  settle(ctx, 's1')
  check('no double notification', notifications.length === 1)
  check('no in-page card was created', window.document.querySelectorAll('.dan-toast').length === 0)
})()

// ---------------------------------------------------------------- scenario 3: pending
;(function pendingQuestionNotifies() {
  console.log('scenario 3: pending question / approval notify')
  const { window, ctx, notifications } = harness()
  ctx._status._set([['s1', statusOf(true, 'question')]])
  check('ask notification sent', notifications.length === 1)
  check('ask title', notifications[0].title === '需要你的回答')
  ctx._status._set([['s1', statusOf(true, 'question')]])
  check('no re-notify for same pending', notifications.length === 1)
  ctx._status._set([['s1', statusOf(true, 'approval')]])
  check('approval notification sent', notifications.length === 2)
  check('approval title', notifications[1].title === '需要你的批准')
  check('no in-page cards', window.document.querySelectorAll('.dan-toast').length === 0)
})()

// ---------------------------------------------------------------- scenario 4: subagent skipped
;(function subagentSkippedByDefault() {
  console.log('scenario 4: subagent rows skipped by default')
  const { ctx, notifications } = harness()
  ctx.sessions.list._set({
    phase: 'ready',
    ids: ['s1'],
    byId: { s1: { id: 's1', displayTitle: '子代理', running: true, origin: 'subagent' } },
    current: 's1',
  })
  ctx.sessions.list._set({
    phase: 'ready',
    ids: ['s1'],
    byId: { s1: { id: 's1', displayTitle: '子代理', running: false, origin: 'subagent' } },
    current: 's1',
  })
  check('no notification for subagent', notifications.length === 0)
})()

// ---------------------------------------------------------------- scenario 5: no synthesized sound
;(function noSynthesizedSound() {
  console.log('scenario 5: no synthesized sound code remains')
  const { window, ctx, notifications } = harness()
  settle(ctx, 's1')
  check('notification sent without any audio', notifications.length === 1)
  check('no AudioContext ever created', window.AudioContext === undefined)
  const style = window.document.getElementById('dsh-agent-notify-style')
  check('no sound options in page copy', style === null || !style.textContent.includes('音量'))
  // Bundle must not reference the audio APIs at all.
  check('bundle has no audio code', !bundleSrc.includes('AudioContext') && !bundleSrc.includes('createOscillator'))
})()

// ---------------------------------------------------------------- scenario 6: settings section registration
;(function settingsSectionRegistered() {
  console.log('scenario 6: settings section registered as first-level page')
  const { ctx } = harness()
  check('slots.register called once', ctx._registered.length === 1)
  const entry = ctx._registered[0]
  check('slot name is settings.section', entry.options.name === 'settings.section')
  check('slot id is agent-notify', entry.options.id === 'agent-notify')
  check('section label is 任务提示', typeof entry.options.label === 'function' && entry.options.label() === '任务提示')
  check('section is a React component', typeof entry.component === 'function')
  // Disabling via preseed stops notifications.
  const h2 = harness({ preseed: { enabled: false } })
  settle(h2.ctx, 's1')
  check('preseed-disabled sends nothing', h2.notifications.length === 0)
})()

// ---------------------------------------------------------------- scenario 7: reconnect resets baseline
;(function reconnectResetsBaseline() {
  console.log('scenario 7: connection/reset re-baselines without notifying')
  const { ctx, notifications } = harness()
  ctx._eventHandlers['connection/reset'].forEach((fn) => fn())
  settle(ctx, 's1')
  check('no notification after reconnect baseline', notifications.length === 0)
})()

// ---------------------------------------------------------------- scenario 8: background mode
;(function systemNotifyBackgroundMode() {
  console.log('scenario 8: background mode — hidden sends, visible suppresses')
  const { window, ctx, notifications } = harness({ preseed: { system: 'background' } })
  setHidden(window, false)
  settle(ctx, 's1')
  check('no notification while visible (background mode)', notifications.length === 0)
  ctx.sessions.list._set({
    phase: 'ready',
    ids: ['s1'],
    byId: { s1: { id: 's1', displayTitle: '会话一', running: true } },
    current: 's1',
  })
  ctx._status._set([['s1', statusOf(true)]])
  setHidden(window, true)
  settle(ctx, 's1')
  check('notification while hidden (background mode)', notifications.length === 1)
})()

// ---------------------------------------------------------------- scenario 9: off / always modes
;(function systemNotifyModes() {
  console.log('scenario 9: off / always modes')
  const { ctx, notifications } = harness({ preseed: { system: 'off' } })
  settle(ctx, 's1')
  check('off mode sent nothing', notifications.length === 0)
  const h2 = harness({ preseed: { system: 'always' } })
  settle(h2.ctx, 's1')
  check('always mode sent while visible', h2.notifications.length === 1)
})()

// ---------------------------------------------------------------- scenario 10: permission denied
;(function systemNotifyPermissionDenied() {
  console.log('scenario 10: denied permission never sends')
  const { window, ctx, notifications } = harness()
  setHidden(window, true)
  window.Notification.permission = 'denied'
  settle(ctx, 's1')
  check('no notification when denied', notifications.length === 0)
})()

// ---------------------------------------------------------------- scenario 11: no floating UI
;(function noFloatingUi() {
  console.log('scenario 11: no floating buttons / corner UI')
  const { window, ctx, notifications } = harness()
  settle(ctx, 's1')
  check('notification still sent', notifications.length === 1)
  check('no .dan-toast elements in DOM', window.document.querySelectorAll('.dan-toast').length === 0)
  check('no sidebar entry injected', window.document.querySelector('[data-dsh-agent-notify-entry]') === null)
  check('no floating corner button', window.document.querySelector('.dan-float-btn') === null)
  check('no .dan-ui container mounted', window.document.getElementById('dsh-agent-notify-container') === null)
})()

// ---------------------------------------------------------------- scenario 12: auto permission request
;(function autoPermissionRequest() {
  console.log('scenario 12: first gesture asks for permission')
  const { window, ctx, notifications } = harness()
  window.Notification.permission = 'default'
  window.document.dispatchEvent(new window.MouseEvent('pointerdown', { bubbles: true }))
  // Wait a macro task so every microtask (bundle realm included) has drained
  // before asserting — vm-realm and Node-realm microtask queues are separate
  // in jsdom, so Promise.then timing is not reliable here.
  return new Promise((resolve) => {
    setTimeout(() => {
      check('requestPermission called once', window.Notification.requestCalls === 1)
      check('granted confirmation notification sent', notifications.length === 1)
      check('confirmation title', notifications[0].title === '系统通知已授权')
      resolve()
    }, 0)
  })
})()

// ---------------------------------------------------------------- scenario 13: click opens session
;(function notificationClickOpensSession() {
  console.log('scenario 13: clicking a notification opens the owning session')
  const { ctx, notifications } = harness()
  settle(ctx, 's1')
  check('one notification', notifications.length === 1)
  notifications[0].onclick()
  check('session opened on click', ctx._opens.length === 1 && ctx._opens[0] === 's1')
})()

// ---------------------------------------------------------------- scenario 14: summary via event window
;(function summaryReadsAssistantEvent() {
  console.log('scenario 14: summary reads newest assistant/message event')
  const { ctx, notifications } = harness()
  ctx.sessions.binding = () => ({
    eventSource: {
      getSnapshot: () => ({
        entries: [
          { type: 'event', event: { type: 'user/message', data: {} } },
          { type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧回答' }] } } } },
          { type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '最新回答内容' }] } } } },
        ],
      }),
    },
  })
  settle(ctx, 's1')
  check('summary notification sent', notifications.length === 1)
  check('summary includes newest answer', notifications[0].options.body.includes('最新回答内容'))
  check('summary does not include older answer', !notifications[0].options.body.includes('旧回答'))
})()

// ------------------------- scenario 14b: final answer from the turn outline
;(function summaryUsesCompletedTurnResponse() {
  console.log('scenario 14b: summary uses the completed turn answer, not a stale event window')
  const { ctx, notifications } = harness()
  // At the running -> false transition the Client has not yet published the
  // final assistant/message into the event window: the durable settlement is
  // held until the assistant-stream end frame arrives. The event window can
  // therefore still end at the previous turn's answer. DSH's turnOutline view
  // commits the newest text-bearing answer as the turn's `response` at
  // turn/end, before the running flag clears.
  ctx.sessions.binding = () => ({
    eventSource: {
      getSnapshot: () => ({
        entries: [
          { type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '上一轮的回答' }] } } } },
        ],
      }),
    },
    session: {
      projections: {
        faceOf: (key) => key === 'turnOutline'
          ? { getSnapshot: () => [
            { turn: 1, seq: 10, prompt: '问题一', response: '上一轮的回答' },
            { turn: 2, seq: 20, prompt: '问题二', response: '这一轮真正的回答' },
          ] }
          : undefined,
      },
    },
  })
  settle(ctx, 's1')
  check('summary notification sent', notifications.length === 1)
  check('summary uses the completed turn answer', notifications[0].options.body.includes('这一轮真正的回答'))
  check('summary does not use the stale event-window answer', !notifications[0].options.body.includes('上一轮的回答'))
})()

// ----------- scenario 14c: done notice waits for the pending settlement
;(function doneNoticeWaitsForSettlement() {
  console.log('scenario 14c: done notice waits for the hanging assistant settlement')
  const { ctx, notifications } = harness()
  const listeners = new Set()
  const answer = (text) => ({
    type: 'event',
    event: {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text }] } },
    },
  })
  const older = answer('上一轮回答')
  const newer = answer('这一轮真正的回答')
  let entries = [
    older,
    { type: 'transient', event: { type: 'assistant/live-chunk', data: { attemptId: 'a1', chunk: {} } } },
  ]
  const eventSource = {
    getSnapshot: () => ({ entries }),
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    _set: (next) => { entries = next; for (const fn of Array.from(listeners)) fn() },
  }
  ctx.sessions.binding = () => ({ eventSource })
  settle(ctx, 's1')
  check('no notification while the settlement is pending', notifications.length === 0)
  eventSource._set([older, newer])
  check('notification sent after settlement', notifications.length === 1)
  check('summary uses the settled answer', notifications[0].options.body.includes('这一轮真正的回答'))
  check('summary does not use the older answer', !notifications[0].options.body.includes('上一轮回答'))
})()

// ---------- scenario 14d: stop title follows the durable turn/end reason
;(function doneTitleFollowsTurnEndReason() {
  console.log('scenario 14d: stop notification title follows turn/end reason')
  const bindReason = (reason) => {
    const h = harness()
    h.ctx.sessions.binding = () => ({
      eventSource: {
        getSnapshot: () => ({
          entries: [
            { type: 'event', event: { type: 'turn/start', data: { turn: 2 } } },
            { type: 'event', event: { type: 'turn/end', data: { turn: 2, reason } } },
          ],
        }),
      },
    })
    settle(h.ctx, 's1')
    return h.notifications
  }

  const timedOut = bindReason({ kind: 'error', error: { code: 'TIMEOUT', message: 'DeepSeek request timed out after 60000ms' } })
  check('timeout notification sent', timedOut.length === 1)
  check('timeout title', timedOut[0].title === '任务异常结束（连接超时）')
  check('timeout detail keeps session title', timedOut[0].options.body.includes('会话一'))
  check('timeout detail includes failure message', timedOut[0].options.body.includes('timed out'))

  const failed = bindReason({ kind: 'error', error: { code: 'UNKNOWN', message: 'boom' } })
  check('generic error title', failed[0].title === '任务异常结束')
  check('generic error detail includes failure message', failed[0].options.body.includes('boom'))

  const stopped = bindReason({ kind: 'aborted', reason: { kind: 'user' } })
  check('aborted title', stopped[0].title === '任务已停止')
  const interrupted = bindReason({ kind: 'interrupted' })
  check('interrupted title', interrupted[0].title === '任务被中断')
  const capped = bindReason({ kind: 'max-tokens' })
  check('max-tokens title', capped[0].title === '输出已达上限')
  const completed = bindReason({ kind: 'completed' })
  check('completed title', completed[0].title === '任务完成')
})()

// ---- scenario 14e: the turn/end reason may arrive with the settlement
;(function doneTitleReadAtSettlement() {
  console.log('scenario 14e: reason published with the settlement is used')
  const { ctx, notifications } = harness()
  const listeners = new Set()
  let entries = [
    { type: 'event', event: { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '上一轮回答' }] } } } },
    { type: 'transient', event: { type: 'assistant/live-chunk', data: { attemptId: 'a1', chunk: {} } } },
  ]
  const eventSource = {
    getSnapshot: () => ({ entries }),
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    _set: (next) => { entries = next; for (const fn of Array.from(listeners)) fn() },
  }
  ctx.sessions.binding = () => ({ eventSource })
  settle(ctx, 's1')
  check('no notification while the settlement is pending', notifications.length === 0)
  eventSource._set([
    {
      type: 'event',
      event: {
        type: 'turn/end',
        data: { turn: 1, reason: { kind: 'error', error: { code: 'TIMEOUT', message: 'request timed out' } } },
      },
    },
  ])
  check('notification sent after settlement', notifications.length === 1)
  check('title uses the reason published with the settlement', notifications[0].title === '任务异常结束（连接超时）')
})()

// ------------------------------------------------- scenario 15: foreground main session
;(function foregroundMainViewSuppressed() {
  console.log('scenario 15: foreground main-view done & pending are suppressed, other cases notify')
  const listSet = (ctx, rows) => ctx.sessions.list._set({
    phase: 'ready', ids: Object.keys(rows), byId: rows,
  })
  const row = (id, running, retainedBy) => ({ id, displayTitle: id, running, retainedBy })

  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, true)
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)]])
    listSet(ctx, { s1: row('s1', false, { mainView: 1 }) })
    check('foreground main session done: no notification', notifications.length === 0)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, true)
    setFocused(window, false)
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)]])
    listSet(ctx, { s1: row('s1', false, { mainView: 1 }) })
    check('hidden main session done: notification', notifications.length === 1)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, false)
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)]])
    listSet(ctx, { s1: row('s1', false, { mainView: 1 }) })
    check('unfocused (but visible) main session done: notification', notifications.length === 1)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, true)
    listSet(ctx, { s1: row('s1', true, {}), s2: row('s2', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)], ['s2', statusOf(true)]])
    listSet(ctx, { s1: row('s1', false, {}), s2: row('s2', true, { mainView: 1 }) })
    check('foreground non-main session done: notification', notifications.length === 1)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, true)
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)]])
    ctx._status._set([['s1', statusOf(true, 'question')]])
    check('foreground main session question: no notification', notifications.length === 0)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, true)
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)]])
    ctx._status._set([['s1', statusOf(true, 'approval')]])
    check('foreground main session approval: no notification', notifications.length === 0)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, true)
    listSet(ctx, { s1: row('s1', true, {}), s2: row('s2', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)], ['s2', statusOf(true)]])
    ctx._status._set([['s1', statusOf(true, 'approval')], ['s2', statusOf(true)]])
    check('foreground approval in another session: notification', notifications.length === 1)
    check('approval title', notifications[0].title === '需要你的批准')
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, false)
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)]])
    ctx._status._set([['s1', statusOf(true, 'approval')]])
    check('unfocused main session approval: notification', notifications.length === 1)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, true)
    setFocused(window, true)
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }) })
    ctx._status._set([['s1', statusOf(true)]])
    ctx._status._set([['s1', statusOf(true, 'approval')]])
    check('hidden main session approval: notification', notifications.length === 1)
  }
  // First-sighting path: a session that appears already pending at baseline.
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, true)
    ctx._status._set([['s1', statusOf(true)], ['s2', statusOf(true, 'approval')]])
    listSet(ctx, { s1: row('s1', true, {}), s2: row('s2', true, { mainView: 1 }) })
    check('first-sighting pending in focused main view: no notification', notifications.length === 0)
  }
  {
    const { window, ctx, notifications } = harness()
    setHidden(window, false)
    setFocused(window, true)
    ctx._status._set([['s1', statusOf(true)], ['s2', statusOf(true, 'approval')]])
    listSet(ctx, { s1: row('s1', true, { mainView: 1 }), s2: row('s2', true, {}) })
    check('first-sighting pending in another session: notification', notifications.length === 1)
  }
})()

// ---------------------------------------------------------------- summary
// Wait a macro task so async scenarios have run their assertions too.
setTimeout(() => {
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail === 0 ? 0 : 1)
}, 50)
