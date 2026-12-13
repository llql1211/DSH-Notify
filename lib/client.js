/**
 * dsh-agent-notify — browser half (hand-written bundle, no build step).
 *
 * What it does:
 *   1. Subscribes to the client sessions list snapshot.
 *   2. When a session flips running:true -> false -> a system notification
 *      titled by the durable `turn/end` reason: "任务完成" only for a
 *      completed turn, "任务异常结束 / 任务已停止 / ..." for failed or
 *      cancelled ones.
 *   3. When a session gains a pending interaction (question / approval /
 *      plan-review) -> "needs your input" system notification, unless the
 *      session is already on screen in the focused main view (see 6).
 *   4. All notices go through the OS-level notification center (browser
 *      Notification API) — no in-page popups, no synthesized sounds.
 *      Clicking a system notification focuses the page and opens the owning
 *      session. The bubble's sound is the Windows notification sound.
 *   5. Settings live as a first-level page in the official DSH settings
 *      surface (`settings.section` slot — Settings → 任务提示, the same
 *      mechanism as Settings → 宠物): notifications / subagents / system
 *      mode / permission / test button. Persisted in localStorage.
 *   6. Both "task done" and "needs your input" bubbles are suppressed when the
 *      owning session is the visible main view and the window is focused —
 *      the user is already looking at the result / approval card, and a
 *      bottom-right OS toast would only cover its buttons.
 *
 * DSH 0.2.x surfaces used here:
 *   - ctx.sessions.list (Session catalog) — titles, running baseline, subagent origin.
 *   - ctx.uiSession.sessionStatus (Map) — pending interaction (.kind); catalog running stays authoritative for done detection.
 *   - ctx.uiWorkspace.openSession(id) — focus/click-through to the owning session.
 *   - ctx.slots.inject('settings.section', ...) — deferred settings page registration.
 *
 * Failure policy: nothing here may take the web shell down — every DOM
 * interaction is guarded, and subscription errors degrade to console logs.
 */
window.__ModuleLoader__.load({
  id: 'dsh-agent-notify',
  factory: (require) => {
    const React = require('react')
    var module = { exports: {} }
    var exports = module.exports

    /** Bump on every behavioral change; shown in the settings page for diagnosing stale bundles. */
    const BUNDLE_VERSION = '0.1.3+upstream.a41c11b'
    try {
      console.log('[dsh-agent-notify] bundle v' + BUNDLE_VERSION + ' loaded')
    } catch (error) { /* ignore */ }

    // ------------------------------------------------------------------ settings
    // v3: synthesized-sound options removed entirely (pure system notices).
    const SETTINGS_KEY = 'dsh.agentNotify.settings.v3'
    const DEFAULT_SETTINGS = {
      enabled: true,
      subagents: false,
      // System-level notifications (browser Notification API): 'off' never
      // sends, 'background' sends only while the page is hidden (you are in
      // another window), 'always' sends for every event.
      system: 'always',
    }

    function loadSettings() {
      const base = Object.assign({}, DEFAULT_SETTINGS)
      try {
        const raw = localStorage.getItem(SETTINGS_KEY)
        if (!raw) return base
        const parsed = JSON.parse(raw)
        if (typeof parsed.enabled === 'boolean') base.enabled = parsed.enabled
        if (typeof parsed.subagents === 'boolean') base.subagents = parsed.subagents
        if (parsed.system === 'off' || parsed.system === 'background' || parsed.system === 'always') {
          base.system = parsed.system
        }
      } catch (error) {
        console.warn('[dsh-agent-notify] settings read failed:', error)
      }
      return base
    }

    const settings = loadSettings()

    function saveSettings() {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
      } catch (error) {
        console.warn('[dsh-agent-notify] settings write failed:', error)
      }
    }

    // ---------------------------------------------------------------- card styles
    const STYLE_ID = 'dsh-agent-notify-style'

    function ensureStyle() {
      if (typeof document === 'undefined') return
      if (document.getElementById(STYLE_ID) !== null) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.setAttribute('data-plugin', 'dsh-agent-notify')
      style.textContent = `
.dan-card { font-size: 13px; line-height: 1.5; max-width: 560px; }
.dan-card h3 { margin: 0 0 4px; font-size: 14px; font-weight: 600; }
.dan-card .dan-card-desc { margin: 0 0 10px; color: var(--dsw-alias-label-secondary, rgba(128, 128, 128, 0.9)); font-size: 12px; }
.dan-card-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 0; min-height: 28px; }
.dan-card-row + .dan-card-row { border-top: 1px solid var(--dsw-specific-divider, rgba(128, 128, 128, 0.15)); }
.dan-card-row > label { display: flex; align-items: center; gap: 8px; cursor: pointer; flex: 1; min-width: 0; }
.dan-card-row .dan-card-hint { font-size: 11px; color: var(--dsw-alias-label-secondary, rgba(128, 128, 128, 0.9)); }
.dan-card input[type="checkbox"] { accent-color: #4f8cff; width: 14px; height: 14px; margin: 0; cursor: pointer; flex: none; }
.dan-card select { background: var(--dsw-specific-input-bg, rgba(128, 128, 128, 0.12)); color: inherit;
  border: 1px solid var(--dsw-specific-input-border, rgba(128, 128, 128, 0.35)); border-radius: 6px;
  font-size: 12px; padding: 3px 6px; cursor: pointer; max-width: 140px; }
.dan-card button.dan-card-btn { border: 1px solid var(--dsw-specific-input-border, rgba(128, 128, 128, 0.35));
  background: transparent; color: inherit; border-radius: 6px; padding: 3px 10px; font-size: 12px; cursor: pointer; }
.dan-card button.dan-card-btn:hover { background: var(--dsw-specific-sidebar-nav-item-hover, rgba(128, 128, 128, 0.12)); }
.dan-card .dan-card-perm { font-size: 11px; color: var(--dsw-alias-label-secondary, rgba(128, 128, 128, 0.9)); white-space: nowrap; }
`
      document.head.appendChild(style)
    }

    function truncate(text, max) {
      if (text.length <= max) return text
      return text.slice(0, max - 1).trimEnd() + '…'
    }

    // ------------------------------------------------- system-level notifications
    const SYSTEM_MODES = {
      off: '不发送',
      background: '后台时发送',
      always: '始终发送',
    }

    function systemNotificationSupported() {
      return typeof window !== 'undefined' && 'Notification' in window
    }

    function systemPermission() {
      if (!systemNotificationSupported()) return 'unsupported'
      return window.Notification.permission // 'granted' | 'denied' | 'default'
    }

    /** Ask the browser for notification permission (must run from a user gesture). */
    function requestSystemPermission() {
      if (!systemNotificationSupported()) return Promise.resolve('unsupported')
      try {
        return Promise.resolve(window.Notification.requestPermission())
      } catch (error) {
        console.warn('[dsh-agent-notify] permission request failed:', error)
        return Promise.resolve('denied')
      }
    }

    /** Whether the current settings want a system notification for this event. */
    function shouldSendSystemNotification() {
      if (!settings.enabled) return false
      if (settings.system === 'off') return false
      if (settings.system === 'always') return true
      // 'background': only while the page is hidden (user is in another window).
      return typeof document !== 'undefined' && document.hidden === true
    }

    /**
     * Push a Windows/system-level notification (browser Notification API).
     * Clicking it focuses the page and opens the owning session.
     *
     * No `tag` on purpose: on Windows, Chrome replaces a still-listed
     * notification with the same tag by updating it in place — the bubble
     * never re-pops. A stale entry in the notification center therefore
     * silently swallows every later notification with that tag. Without a
     * tag every notice is a fresh bubble.
     */
    function sendSystemNotification(kind, title, detail, sessionId) {
      if (!shouldSendSystemNotification()) return
      if (systemPermission() !== 'granted') return
      try {
        const body = detail && detail !== '' ? detail : title
        const notification = new window.Notification(title, {
          body: truncate(body, 200),
        })
        notification.onclick = () => {
          try {
            window.focus()
            if (sessionId && ctxRef) {
              const workspace = ctxRef.uiWorkspace
              if (workspace && typeof workspace.openSession === 'function') {
                workspace.openSession(sessionId)
              } else if (
                ctxRef.sessions && typeof ctxRef.sessions.open === 'function'
              ) {
                // Fallback for older catalogs that still owned session opening.
                ctxRef.sessions.open(sessionId)
              }
            }
          } catch (error) { /* ignore */ }
          try { notification.close() } catch (error) { /* ignore */ }
        }
      } catch (error) {
        console.warn('[dsh-agent-notify] system notification failed:', error)
      }
    }

    /**
     * Diagnostic: send a system notification regardless of the configured send
     * mode (permission still applies). Returns a short result string so the
     * settings page can show exactly what happened.
     */
    function sendTestNotification() {
      if (systemPermission() === 'denied') return '权限被拒绝：点地址栏 🔒 → 网站设置 → 通知 → 允许'
      if (systemPermission() === 'default') return '未授权：再点一次本按钮触发浏览器询问'
      if (systemPermission() === 'unsupported') return '浏览器不支持系统通知（请用 Edge / Chrome）'
      try {
        const notification = new window.Notification('测试通知', {
          body: '如果你看到这条消息，系统通知链路正常 ✓',
        })
        notification.onclick = () => {
          try { window.focus() } catch (error) { /* ignore */ }
          try { notification.close() } catch (error) { /* ignore */ }
        }
        return '已发送 ✓（若未弹出，检查 Windows 通知设置与专注助手）'
      } catch (error) {
        console.warn('[dsh-agent-notify] test notification failed:', error)
        return '发送失败：' + (error && error.message ? error.message : String(error))
      }
    }

    // Ask for notification permission on the first user gesture (browsers
    // require a gesture for the permission prompt). Asked at most once.
    let permissionAsked = false
    function maybeAskPermission() {
      if (permissionAsked) return
      if (!systemNotificationSupported()) return
      if (settings.system === 'off') return
      if (window.Notification.permission !== 'default') return
      permissionAsked = true
      requestSystemPermission().then((permission) => {
        if (permission === 'granted') {
          sendSystemNotification('done', '系统通知已授权', '任务完成时将弹出系统级通知')
        }
      })
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', maybeAskPermission, { passive: true })
      document.addEventListener('keydown', maybeAskPermission, { passive: true })
    }

    // ------------------------------------------------------------------- card UI
    /**
     * The settings page registered into the official `settings.section` slot
     * (Settings → 任务提示). Built with plain createElement — no JSX, no
     * build step. Reads/writes the bundle-level settings object and persists
     * to localStorage; component state only drives re-renders.
     */
    function SettingsCard() {
      const [state, setState] = React.useState({
        enabled: settings.enabled,
        subagents: settings.subagents,
        system: settings.system,
        perm: systemPermission(),
      })
      const update = (patch) => {
        Object.assign(settings, patch)
        saveSettings()
        setState((prev) => ({ ...prev, ...patch }))
      }
      const refreshPerm = () => setState((prev) => ({ ...prev, perm: systemPermission() }))

      const e = React.createElement
      const row = (labelText, control, hint) =>
        e('div', { className: 'dan-card-row', key: labelText },
          e('label', null, control, labelText),
          hint !== undefined ? e('span', { className: 'dan-card-hint' }, hint) : null)

      const cb = (checked, onChange) =>
        e('input', {
          type: 'checkbox',
          checked,
          onChange: (ev) => onChange(ev.target.checked),
        })

      const permLabel =
        state.perm === 'granted' ? '✓ 已授权' :
        state.perm === 'denied' ? '✕ 已拒绝' :
        state.perm === 'unsupported' ? '浏览器不支持' : '未授权'

      return e('div', { className: 'dan-card' },
        e('h3', null, '通知设置（agent 完成提醒）'),
        e('p', { className: 'dan-card-desc' },
          'agent 执行完任务或需要你输入 / 批准时，弹出 Windows 系统通知（声音为系统通知音，由 Windows 设置控制）。'),
        e('p', { className: 'dan-card-desc', style: { marginTop: '4px', fontSize: '11px' } },
          '版本 v' + BUNDLE_VERSION + ' · 当前：通知 ' + (state.enabled ? '开' : '关') +
          ' · 系统通知 ' + SYSTEM_MODES[state.system] + ' · 权限 ' + permLabel),
        row('启用通知', cb(state.enabled, (v) => {
          update({ enabled: v })
          if (v) sendSystemNotification('done', '通知已开启', '任务完成时将弹出系统通知')
        })),
        row('包含子代理通知', cb(state.subagents, (v) => update({ subagents: v }))),
        row('系统通知', e('select', {
          value: state.system,
          onChange: (ev) => update({ system: ev.target.value }),
        }, Object.keys(SYSTEM_MODES).map((mode) =>
          e('option', { value: mode, key: mode }, SYSTEM_MODES[mode])))),
        row('权限', e('span', { className: 'dan-card-perm' }, permLabel),
          state.perm === 'denied' ? '被拒绝：点地址栏 🔒 图标 → 网站设置 → 通知 → 允许' : ''),
        row('测试', e('button', {
          className: 'dan-card-btn',
          onClick: () => {
            const send = () => {
              const result = sendTestNotification()
              setState((prev) => ({ ...prev, lastTest: result }))
            }
            if (systemPermission() === 'default') {
              requestSystemPermission().then(() => { refreshPerm(); send() })
            } else {
              send()
            }
          },
        }, '发送测试通知'),
          state.lastTest ? state.lastTest : '点击立即弹一条系统通知，用于诊断'),
      )
    }

    // ------------------------------------------------------------------- detection
    // SessionId -> { running, pending } baseline; transitions drive notifications.
    const prevStates = new Map()
    let ctxRef = null

    const PENDING_LABELS = {
      question: { title: '需要你的回答', kind: 'ask' },
      approval: { title: '需要你的批准', kind: 'warn' },
      'plan-review': { title: '请审阅计划', kind: 'warn' },
    }

    function pendingInfo(kind) {
      return PENDING_LABELS[kind] || { title: '需要你的操作', kind: 'ask' }
    }

    /**
     * Read the answer of the turn that just finished for a Session.
     *
     * The event window alone is *not* a reliable source at the moment a task
     * completes: the Client holds the final `assistant/message` settlement
     * until the assistant-stream end frame arrives, while `running` flips to
     * false on a separate host event. Reading the window in that gap returns
     * the previous turn's answer — the "second-to-last message" symptom.
     *
     * DSH's `turnOutline` projection folds the newest text-bearing assistant
     * message of a turn into that turn's `response` on `turn/end`, i.e. before
     * the running flag clears, and its client-facing value is pushed through
     * the projection channel. Prefer it when available; keep the event-window
     * scan (and the legacy `getSnapshot().nodes` fallback) for older builds.
     */
    function lastAssistantText(sessionId) {
      try {
        const sessions = ctxRef && ctxRef.sessions
        if (!sessions || typeof sessions.binding !== 'function') return ''
        const binding = sessions.binding(sessionId)
        if (!binding) return ''

        const session = binding.session
        if (session && session.projections && typeof session.projections.faceOf === 'function') {
          try {
            const face = session.projections.faceOf('turnOutline')
            const outline = face && typeof face.getSnapshot === 'function' ? face.getSnapshot() : undefined
            // The wire view of `turnOutline` is the turns array itself; accept
            // `{ turns }` as well so a shape change still yields the answer.
            const turns = Array.isArray(outline) ? outline
              : (outline && Array.isArray(outline.turns) ? outline.turns : [])
            const last = turns.length > 0 ? turns[turns.length - 1] : undefined
            if (last && typeof last.response === 'string' && last.response.trim() !== '') {
              return truncate(last.response.replace(/\s+/g, ' ').trim(), 90)
            }
          } catch (error) {
            console.warn('[dsh-agent-notify] turn outline read failed:', error)
          }
        }

        const source = binding.eventSource
        if (source && typeof source.getSnapshot === 'function') {
          const eventWindow = source.getSnapshot()
          const entries = eventWindow && Array.isArray(eventWindow.entries) ? eventWindow.entries : []
          for (let i = entries.length - 1; i >= 0; i--) {
            const event = entries[i] && entries[i].event
            if (!event || event.type !== 'assistant/message') continue
            const message = event.data && event.data.message
            const content = message && message.content
            if (!Array.isArray(content)) continue
            const parts = []
            for (const block of content) {
              if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
                parts.push(block.text.trim())
              }
            }
            const text = parts.join(' ').replace(/\s+/g, ' ').trim()
            if (text !== '') return truncate(text, 90)
          }
        }

        if (session && typeof session.getSnapshot === 'function') {
          const snap = session.getSnapshot()
          const nodes = snap && Array.isArray(snap.nodes) ? snap.nodes : []
          for (let i = nodes.length - 1; i >= 0; i--) {
            const node = nodes[i]
            if (!node || node.kind !== 'assistant') continue
            const blocks = Array.isArray(node.blocks) ? node.blocks : []
            const parts = []
            for (const block of blocks) {
              if (block && block.kind === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
                parts.push(block.text.trim())
              }
            }
            const text = parts.join(' ').replace(/\s+/g, ' ').trim()
            if (text !== '') return truncate(text, 90)
          }
        }
      } catch (error) {
        console.warn('[dsh-agent-notify] summary read failed:', error)
      }
      return ''
    }

    /**
     * True while the Client event window still carries transient assistant
     * stream chunks. Those rows are retired only when the durable settlement
     * for the attempt is published, so their presence means the final
     * `assistant/message` has not reached the window yet.
     */
    function assistantStreamPending(binding) {
      try {
        const source = binding && binding.eventSource
        if (!source || typeof source.getSnapshot !== 'function') return false
        const window = source.getSnapshot()
        const entries = window && Array.isArray(window.entries) ? window.entries : []
        for (const entry of entries) {
          if (!entry) continue
          if (entry.type === 'transient') return true
          if (entry.event && entry.event.type === 'assistant/live-chunk') return true
        }
      } catch (error) { /* ignore: an unreadable window is treated as settled */ }
      return false
    }

    /**
     * Read the newest durable `turn/end` reason from the Client event window.
     *
     * DSH ends a turn with a structured reason (`completed`, `error`,
     * `aborted`, `interrupted`, `max-tokens`, ...), but publishes it on a
     * different channel from the catalog's `running` bit: a failed or cancelled
     * attempt also stops the session and lights the sidebar's green dot. The
     * reason is what lets the stop notice tell those cases apart.
     */
    function lastTurnEndReason(binding) {
      try {
        const source = binding && binding.eventSource
        if (!source || typeof source.getSnapshot !== 'function') return undefined
        const eventWindow = source.getSnapshot()
        const entries = eventWindow && Array.isArray(eventWindow.entries) ? eventWindow.entries : []
        for (let i = entries.length - 1; i >= 0; i--) {
          const event = entries[i] && entries[i].event
          if (!event || event.type !== 'turn/end') continue
          const reason = event.data && event.data.reason
          return reason && typeof reason === 'object' ? reason : undefined
        }
      } catch (error) {
        console.warn('[dsh-agent-notify] turn end read failed:', error)
      }
      return undefined
    }

    /** Provider-neutral LLM failure codes that mean the connection ended early. */
    const CONNECTION_FAILURE_CODES = {
      TIMEOUT: '任务异常结束（连接超时）',
      TRANSPORT: '任务异常结束（连接中断）',
      STREAM_CLOSED: '任务异常结束（连接中断）',
    }

    /**
     * User-facing title for a stopped turn. Only a genuinely completed turn is
     * called "任务完成". Unknown reasons (and missing reasons on older DSH
     * builds) keep the historical title so the notice is never lost.
     */
    function doneTitleFor(reason) {
      const kind = reason && typeof reason.kind === 'string' ? reason.kind : ''
      if (kind === 'error') {
        const failure = reason.error || {}
        const code = typeof failure.code === 'string' ? failure.code : ''
        const message = typeof failure.message === 'string' ? failure.message : ''
        if (CONNECTION_FAILURE_CODES[code]) return CONNECTION_FAILURE_CODES[code]
        if (/timed?\s*out|timeout|ETIMEDOUT|超时/i.test(message)) return '任务异常结束（连接超时）'
        return '任务异常结束'
      }
      if (kind === 'aborted') return '任务已停止'
      if (kind === 'interrupted') return '任务被中断'
      if (kind === 'max-tokens') return '输出已达上限'
      return '任务完成'
    }

    /** Short, human-readable failure detail for an error-ending turn. */
    function failureDetail(reason) {
      if (!reason || reason.kind !== 'error') return ''
      const failure = reason.error || {}
      const message = typeof failure.message === 'string'
        ? failure.message.replace(/\s+/g, ' ').trim()
        : ''
      return message === '' ? '' : truncate(message, 90)
    }

    /**
     * Send the stop notice once the just-finished answer is readable.
     * `running` flips on a different channel from the session event window, so
     * at that instant the window can still hold the previous turn's answer
     * plus the live chunks of an attempt that has not settled. Waiting for
     * those chunks to retire makes the summary and the `turn/end` reason read
     * the current attempt instead of the previous one.
     */
    function sendDoneNotification(id, title) {
      const sessions = ctxRef && ctxRef.sessions
      const binding = sessions && typeof sessions.binding === 'function'
        ? sessions.binding(id)
        : undefined
      const compose = () => {
        // Read at compose time: the reason may arrive with the settlement that
        // the wait above is holding for.
        const reason = lastTurnEndReason(binding)
        const noticeTitle = doneTitleFor(reason)
        const summaryText = lastAssistantText(id)
        const failure = failureDetail(reason)
        const facts = []
        if (failure !== '') facts.push(failure)
        if (summaryText !== '') facts.push(summaryText)
        const detail = facts.length > 0 ? title + ' · ' + facts.join(' · ') : title
        sendSystemNotification('done', noticeTitle, detail, id)
      }
      if (!assistantStreamPending(binding)) {
        compose()
        return
      }
      let settled = false
      let unsubscribe = null
      let timer = null
      const finish = () => {
        if (settled) return
        settled = true
        if (unsubscribe) {
          try { unsubscribe() } catch (error) { /* ignore */ }
        }
        if (timer !== null) clearTimeout(timer)
        compose()
      }
      try {
        unsubscribe = binding.eventSource.subscribe(() => {
          if (!assistantStreamPending(binding)) finish()
        })
      } catch (error) { unsubscribe = null }
      // A failed/abandoned attempt may never retire cleanly; still notify.
      timer = setTimeout(finish, 1000)
    }

    /**
     * Unified UI status for one session (0.2.x). The catalog's SessionSummary no
     * longer carries pendingInteraction; uiSession.sessionStatus is the authority
     * for both the live running flag and the pending question/approval/plan kind.
     */
    function statusFor(sessionId) {
      const uiSession = ctxRef && ctxRef.uiSession
      if (!uiSession || !uiSession.sessionStatus || typeof uiSession.sessionStatus.getSnapshot !== 'function') {
        return undefined
      }
      try {
        const snapshot = uiSession.sessionStatus.getSnapshot()
        return snapshot && typeof snapshot.get === 'function' ? snapshot.get(sessionId) : undefined
      } catch (error) {
        console.warn('[dsh-agent-notify] status read failed:', error)
        return undefined
      }
    }

    /**
     * True when the session is the one currently shown in DSH's main view while
     * the window is actually in the foreground (page visible AND focused). The
     * user can already see the finished reply / the pending approval card, so a
     * system bubble would be noise at best — and on Windows it lands in the
     * bottom-right corner, right where the approval card's confirm button sits,
     * so it can actively block the action. `document.hidden` alone is not
     * enough: when the window loses focus to another app but stays on the
     * desktop, the page is still visible yet the user cannot see the card, so
     * the bubble must still be sent.
     *
     * DSH 0.2.x does not expose a `current` id on the list snapshot; the main
     * view is marked by a positive `retainedBy.mainView` count on the row (the
     * same signal `uiSession` uses to publish its main binding). Older catalogs
     * without that field simply never suppress.
     */
    function isVisibleMainSession(sessionId, snap) {
      if (typeof document === 'undefined') return false
      if (document.hidden !== false || document.hasFocus() !== true) return false
      const byId = (snap && snap.byId) || {}
      for (const id of Object.keys(byId)) {
        const retainedBy = byId[id] && byId[id].retainedBy
        if (retainedBy && (retainedBy.mainView || 0) > 0) return id === sessionId
      }
      return false
    }

    function handleListChange() {
      try {
        const sessions = ctxRef && ctxRef.sessions
        if (!sessions) return
        const snap = sessions.list.getSnapshot()
        if (!snap || snap.phase !== 'ready') return
        const byId = snap.byId || {}
        for (const id of Object.keys(byId)) {
          const summary = byId[id]
          if (!summary) continue
          // Subagent rows are skipped unless enabled in settings.
          if (summary.origin === 'subagent' && !settings.subagents) {
            prevStates.delete(id)
            continue
          }
          const was = prevStates.get(id)
          // The catalog's running bit is kept in sync with `api-session/status`
          // mutations, so it is the stable source for the done transition. The
          // unified status store is authoritative only for pending interactions.
          const nowRunning = summary.running === true
          const status = statusFor(id)
          const pending = status && status.pendingInteraction
          const nowPending = pending && typeof pending.kind === 'string'
            ? pending.kind
            : undefined
          if (was === undefined) {
            // First sighting (page load / reconnect baseline): record it and
            // never replay a finish. A session that appears already waiting on
            // the user is still worth a prompt — an unanswered question must
            // not be silently swallowed by the baseline — unless its card is
            // already on screen in the focused main view.
            if (nowPending !== undefined && !isVisibleMainSession(id, snap)) {
              const info = pendingInfo(nowPending)
              sendSystemNotification(info.kind, info.title, summary.displayTitle || id, id)
            }
            prevStates.set(id, { running: nowRunning, pending: nowPending })
            continue
          }
          if (
            was.running && !nowRunning && was.pending === undefined &&
            !isVisibleMainSession(id, snap)
          ) {
            const title = summary.displayTitle || id
            sendDoneNotification(id, title)
          }
          // A pending interaction in the focused main view is already on
          // screen — the approval / question card is right there. A Windows
          // toast lands in the bottom-right corner and covers that card's
          // confirm button, so suppress it. Every other case (window
          // unfocused or hidden, or the pending session is not the one on
          // screen) still notifies. Note the state is recorded either way:
          // losing focus later must not replay a stale pending notification.
          if (nowPending !== undefined && was.pending !== nowPending &&
              !isVisibleMainSession(id, snap)) {
            const info = pendingInfo(nowPending)
            sendSystemNotification(info.kind, info.title, summary.displayTitle || id, id)
          }
          prevStates.set(id, { running: nowRunning, pending: nowPending })
        }
        for (const id of Array.from(prevStates.keys())) {
          if (!(id in byId)) prevStates.delete(id)
        }
      } catch (error) {
        console.warn('[dsh-agent-notify] list change handling failed:', error)
      }
    }

    function resetBaseline() {
      // Drop every tracked state without re-baselining from the stale
      // snapshot: the list is about to be re-pulled, and the first snapshot
      // after the reset becomes the new baseline. Re-baselining from the old
      // snapshot would replay a finish (running true -> false) that happened
      // while disconnected as a false "task done".
      prevStates.clear()
    }

    // ------------------------------------------------------------------------ apply
    let applied = false

    // 0.2.2-rc.2 起 uiSession.sessionStatus 是独立注入服务；未声明时读取会抛
    // "cannot get property ... without inject"，导致会话列表回调整轮中断。
    exports.inject = ['slots', 'sessions', 'uiSession', 'uiSession.sessionStatus', 'uiWorkspace']

    exports.apply = function apply(ctx) {
      if (applied) return
      applied = true
      ctxRef = ctx
      try {
        const sessions = ctx.sessions
        if (!sessions || !sessions.list || typeof sessions.list.subscribe !== 'function') {
          console.warn('[dsh-agent-notify] sessions list service unavailable; notifications disabled')
          return
        }
        const unsubscribe = sessions.list.subscribe(handleListChange)
        ctx.effect(() => unsubscribe, 'agent-notify: sessions list subscription')
        const uiSession = ctx.uiSession
        if (uiSession && uiSession.sessionStatus && typeof uiSession.sessionStatus.subscribe === 'function') {
          const unsubscribeStatus = uiSession.sessionStatus.subscribe(handleListChange)
          ctx.effect(() => unsubscribeStatus, 'agent-notify: session status subscription')
        } else {
          console.warn('[dsh-agent-notify] uiSession status unavailable; using catalog running state only')
        }
        ctx.on('connection/reset', resetBaseline)
        // Register a first-level settings page (Settings → 任务提示). The slot
        // only exists while its owner is mounted, so 0.2.x requires a deferred
        // registration through ctx.slots.inject.
        if (ctx.slots && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
          try {
            ensureStyle()
            const unregister = ctx.slots.inject('settings.section', () => ctx.slots.register({
              name: 'settings.section',
              id: 'agent-notify',
              order: 131,
              label: () => '任务提示',
            }, SettingsCard))
            if (typeof unregister === 'function') {
              ctx.effect(() => unregister, 'agent-notify: settings section')
            }
          } catch (error) {
            console.warn('[dsh-agent-notify] settings section registration failed:', error)
          }
        } else {
          console.warn('[dsh-agent-notify] slots service unavailable; settings section not registered')
        }
        // Establish the baseline once services are ready.
        handleListChange()
        // Console diagnostic hook: `window.__agentNotify.test()` sends a test
        // notification and returns the exact result string.
        try {
          window.__agentNotify = {
            version: BUNDLE_VERSION,
            settings: () => Object.assign({}, settings),
            permission: () => systemPermission(),
            test: () => sendTestNotification(),
          }
        } catch (error) {
          console.warn('[dsh-agent-notify] debug hook install failed:', error)
        }
      } catch (error) {
        console.warn('[dsh-agent-notify] apply failed:', error)
      }
    }

    return module.exports
  },
})
