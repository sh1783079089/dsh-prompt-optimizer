/**
 * DSH Go native UI adapter for `@tick47/dsh-prompt-optimizer`.
 *
 * Bridges the host optimization core (`handle`) to `ctx.dshGo` slots:
 * - `composer.actions` (`optimize`): captures the composer draft and opens the
 *   bottom-sheet panel, starting optimization immediately when a draft exists.
 * - `panels` (`optimizer`): renders a View v2 interactive workflow (with View v1
 *   fallback) for editing the draft, answering clarifying questions, and
 *   copying or inserting the optimized prompt.
 *
 * Zero runtime dependencies. Transient drafts and answers stay in memory only
 * while a panel session is active and are cleared when the plugin unloads or
 * the session goes idle.
 */

const ACTION_ID = 'optimize'
const TOOL_ACTION_ID = 'optimize-tool'
const PANEL_ID = 'optimizer'
const MAX_SESSIONS = 16
const IDLE_TTL_MS = 5 * 60_000
const MAX_INSERT_CHARS = 2_000
const MAX_COPY_CHARS = 8_000
const MAX_FIELD_CHARS = 2_000
const MAX_ANSWER_CHARS = 500
const MAX_TEXT_CHARS = 1_900

const STRINGS = {
  zh: {
    subtitle: '用模型重写草稿；若缺少关键信息，先向你追问。',
    inputLabel: '你的提示词',
    placeholder: '把想改进的提示词粘贴或写在这里…',
    optimize: '优化提示词',
    optimizing: '正在优化提示词，请稍候…',
    cancel: '取消',
    cancelled: '已取消优化',
    back: '返回修改',
    questionsHint: '知道多少写多少，留空的会跳过。',
    continue: '继续优化',
    skip: '跳过，直接优化',
    answerPlaceholder: '你的回答',
    original: '原始草稿',
    resultTitle: '优化后的提示词',
    shapeFresh: '完整提示词',
    shapeContinue: '增量指令',
    notes: '改动说明',
    copy: '复制',
    copied: '已复制到剪贴板',
    copiedTruncated: '已复制前 8000 字',
    insert: '插入输入框',
    inserted: '已插入输入框',
    insertTooLong: '超过 2000 字上限，已改为复制',
    insertNote: '注：当前版本 DSH Go 暂不支持原地替换输入框草稿，「插入输入框」仅在光标处追加（限 2000 字），可能不起预期作用，建议优先使用「复制」。',
    regenerate: '再优化一次',
    contextLabel: '参考本会话上下文',
    contextMode: '上下文整理方式',
    contextAi: 'AI 摘要',
    contextLocal: '本地压缩',
    summaryAi: 'AI 摘要',
    summaryCached: 'AI 摘要（缓存）',
    summaryLocal: '本地压缩',
    contextUsed: '{messages} 条消息，{chars} / {budget} 字',
    contextUsedPlain: '{messages} 条消息，{chars} 字',
    contextTruncated: '，较早部分已省略',
    contextEmpty: '本会话暂无更早的消息。',
    v1Hint: '当前 App 版本不支持原生表单输入。请在聊天输入框写好提示词后，再点「优化提示词」胶囊。',
    v1QuestionsHint: '当前 App 版本不支持表单回答，可直接跳过追问继续优化。',
    errors: {
      EMPTY: '请先写一段提示词。',
      TOO_LONG: '提示词太长了。',
      NO_LLM: '当前配置没有运行模型服务。',
      NO_MODEL: '请在对话中选择模型，或在插件设置中选择专用模型。',
      OPTIMIZER_MODEL_REQUIRED: '请在「提示词优化」插件设置中选择专用模型。',
      MODEL: '模型调用失败。',
      UNREADABLE: '优化服务返回了无法识别的内容。',
      NO_QUESTIONS: '模型表示需要补充信息，但没有列出问题。',
      UNKNOWN: '优化失败。',
    },
  },
  en: {
    subtitle: 'Rewrite the draft with the model, or answer what it still needs.',
    inputLabel: 'Your prompt',
    placeholder: 'Paste or write the prompt you want to improve…',
    optimize: 'Optimize',
    optimizing: 'Optimizing prompt, please wait…',
    cancel: 'Cancel',
    cancelled: 'Optimization cancelled',
    back: 'Back to draft',
    questionsHint: 'Answer what you know, then continue. Blank answers are skipped.',
    continue: 'Continue',
    skip: 'Skip and optimize',
    answerPlaceholder: 'Your answer',
    original: 'Original draft',
    resultTitle: 'Optimized prompt',
    shapeFresh: 'Full prompt',
    shapeContinue: 'Delta instruction',
    notes: 'What changed',
    copy: 'Copy',
    copied: 'Copied to clipboard',
    copiedTruncated: 'Copied first 8,000 chars',
    insert: 'Insert into composer',
    inserted: 'Inserted into composer',
    insertTooLong: 'Over 2,000 chars; copied instead',
    insertNote: 'Note: Current DSH Go does not support replacing the composer draft in place. "Insert into composer" only appends at the caret (max 2,000 chars) and may not work as expected — use "Copy" instead.',
    regenerate: 'Optimize again',
    contextLabel: 'Use this conversation as context',
    contextMode: 'How to prepare context',
    contextAi: 'AI summary',
    contextLocal: 'Local compression',
    summaryAi: 'AI summary',
    summaryCached: 'AI summary (cached)',
    summaryLocal: 'Local compression',
    contextUsed: '{messages} messages, {chars} / {budget} chars',
    contextUsedPlain: '{messages} messages, {chars} chars',
    contextTruncated: ', earlier parts elided',
    contextEmpty: 'No earlier messages in this session.',
    v1Hint: 'This App version does not support native form inputs. Write your prompt in the composer first, then tap "Optimize".',
    v1QuestionsHint: 'This App version does not support form answers. You can skip the questions to optimize directly.',
    errors: {
      EMPTY: 'Write a prompt first.',
      TOO_LONG: 'That prompt is too long.',
      NO_LLM: 'The model service is not running in this profile.',
      NO_MODEL: 'Choose a conversation model or set a dedicated model in plugin settings.',
      OPTIMIZER_MODEL_REQUIRED: 'Choose a dedicated model in Prompt optimizer settings.',
      MODEL: 'The model call failed.',
      UNREADABLE: 'The optimizer returned an unreadable response.',
      NO_QUESTIONS: 'The model asked for details but listed none.',
      UNKNOWN: 'Optimization failed.',
    },
  },
}

/**
 * Register the DSH Go native composer action and bottom-sheet panel.
 * @param ctx - Cordis context with `ctx.dshGo` injected.
 * @param deps - shared optimization runner and default-settings reader.
 */
export function registerDshGo(ctx, { optimize, readDefaults }) {
  const dshGo = ctx.dshGo
  if (!dshGo || typeof dshGo.on !== 'function' || typeof dshGo.panel !== 'function') return

  const sessions = new Map()
  let disposed = false

  function dropSession(key) {
    const state = sessions.get(key)
    if (!state) return
    clearTimeout(state.idleTimer)
    state.emitters.clear()
    sessions.delete(key)
  }

  function touchIdle(key, state) {
    clearTimeout(state.idleTimer)
    if (state.emitters.size > 0 || state.busy) return
    state.idleTimer = setTimeout(() => dropSession(key), IDLE_TTL_MS)
    state.idleTimer.unref?.()
  }

  function getOrCreate(scope, locale) {
    const key = scopeKey(scope)
    let state = sessions.get(key)
    if (!state) {
      const defaults = readDefaults()
      state = {
        key,
        sessionId: typeof scope?.sessionId === 'string' && scope.sessionId.length > 0 ? scope.sessionId : undefined,
        locale: pickLocale(locale),
        view: 'edit',
        draft: '',
        questions: [],
        answers: [],
        result: '',
        shape: null,
        notes: [],
        contextMeta: null,
        useContext: defaults.useContext,
        summaryMode: defaults.summaryMode,
        busy: false,
        error: null,
        requestSeq: 0,
        emitters: new Set(),
        idleTimer: undefined,
      }
      if (sessions.size >= MAX_SESSIONS) {
        const oldestKey = sessions.keys().next().value
        if (oldestKey !== undefined) dropSession(oldestKey)
      }
      sessions.set(key, state)
    } else if (locale) {
      state.locale = pickLocale(locale)
    }
    clearTimeout(state.idleTimer)
    return state
  }

  function pushData(state) {
    if (disposed) return
    const payload = toPanelData(state)
    for (const emit of state.emitters) {
      try { emit(payload) } catch { /* bridge guards emitter errors */ }
    }
  }

  function refreshPanel(state, scope) {
    if (disposed) return
    pushData(state)
    if (typeof dshGo.refresh === 'function') {
      try {
        dshGo.refresh(PANEL_ID, state.sessionId ? { sessionId: state.sessionId } : scope)
      } catch { /* ignore refresh failures on older bridges */ }
    }
  }

  function startOptimize(state, scope, { answers = [], force = false } = {}) {
    const draft = typeof state.draft === 'string' ? state.draft.trim() : ''
    const t = STRINGS[state.locale] ?? STRINGS.en
    if (draft.length === 0) {
      state.error = t.errors.EMPTY
      state.busy = false
      state.view = 'edit'
      refreshPanel(state, scope)
      return false
    }

    const seq = state.requestSeq + 1
    state.requestSeq = seq
    state.draft = draft
    state.busy = true
    state.error = null
    clearTimeout(state.idleTimer)

    Promise.resolve()
      .then(() => optimize({
        draft,
        answers,
        force,
        locale: state.locale,
        sessionId: state.sessionId,
        useContext: state.useContext,
        summaryMode: state.summaryMode,
      }))
      .then(response => {
        if (disposed || state.requestSeq !== seq) return
        state.busy = false
        const payload = response?.payload
        if (!payload?.ok) {
          state.error = localizeError(payload, state.locale)
          refreshPanel(state, scope)
          touchIdle(state.key, state)
          return
        }
        state.contextMeta = payload.context ?? null
        if (payload.stage === 'questions' && Array.isArray(payload.questions) && payload.questions.length > 0) {
          state.view = 'questions'
          state.questions = payload.questions.slice(0, 4)
          state.answers = state.questions.map(() => '')
          state.result = ''
          state.shape = null
          state.notes = []
        } else {
          state.view = 'result'
          state.result = typeof payload.prompt === 'string' ? payload.prompt : ''
          state.shape = payload.shape ?? null
          state.notes = Array.isArray(payload.notes) ? payload.notes : []
        }
        refreshPanel(state, scope)
        touchIdle(state.key, state)
      })
      .catch(error => {
        if (disposed || state.requestSeq !== seq) return
        state.busy = false
        state.error = localizeError({ code: 'UNKNOWN', message: error?.message }, state.locale)
        refreshPanel(state, scope)
        touchIdle(state.key, state)
      })

    return true
  }

  ctx.effect(() => {
    const onTrigger = (scope, event) => {
      const state = getOrCreate(scope, event?.locale)
      const defaults = readDefaults()
      const incomingDraft = typeof scope?.draft === 'string' ? scope.draft.trim() : ''

      // Reset to a clean run for the tapped composer state.
      state.requestSeq += 1
      state.view = 'edit'
      state.draft = incomingDraft
      state.questions = []
      state.answers = []
      state.result = ''
      state.shape = null
      state.notes = []
      state.contextMeta = null
      state.useContext = defaults.useContext
      state.summaryMode = defaults.summaryMode
      state.busy = false
      state.error = null

      // When the composer already has a draft, start optimizing immediately as the sheet opens.
      if (incomingDraft.length > 0) {
        startOptimize(state, scope, { answers: [], force: false })
      }
      pushData(state)
      return { open: `panel:${PANEL_ID}` }
    }

    const offAction = dshGo.on(ACTION_ID, onTrigger)
    const offTool = dshGo.on(TOOL_ACTION_ID, onTrigger)

    const offPanel = dshGo.panel(PANEL_ID, {
      view(scope, caps) {
        const state = getOrCreate(scope, caps?.locale)
        return buildView(state, caps)
      },
      data(scope, emit, caps) {
        const state = getOrCreate(scope, caps?.locale)
        state.emitters.add(emit)
        emit(toPanelData(state))
        return () => {
          state.emitters.delete(emit)
          touchIdle(state.key, state)
        }
      },
      actions: {
        optimize(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          const values = event?.value?.values
          if (values && typeof values === 'object') {
            if (typeof values['data.form.draft'] === 'string') {
              state.draft = values['data.form.draft']
            }
            if (typeof values['data.form.useContext'] === 'boolean') {
              state.useContext = values['data.form.useContext']
            }
            if (values['data.form.summaryMode'] === 'ai' || values['data.form.summaryMode'] === 'local') {
              state.summaryMode = values['data.form.summaryMode']
            }
          }
          startOptimize(state, scope, { answers: [], force: false })
          pushData(state)
          return { refresh: true }
        },
        submitAnswers(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          const values = event?.value?.values
          const pairs = []
          state.answers = state.questions.map((question, index) => {
            const raw = values && typeof values === 'object' ? values[`data.form.q${index}`] : state.answers[index]
            const answer = typeof raw === 'string' ? raw.trim() : ''
            if (answer.length > 0) pairs.push({ question, answer })
            return answer
          })
          startOptimize(state, scope, { answers: pairs, force: true })
          pushData(state)
          return { refresh: true }
        },
        skip(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          startOptimize(state, scope, { answers: [], force: true })
          pushData(state)
          return { refresh: true }
        },
        regenerate(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          startOptimize(state, scope, { answers: [], force: false })
          pushData(state)
          return { refresh: true }
        },
        back(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          state.requestSeq += 1
          state.busy = false
          state.error = null
          state.view = 'edit'
          pushData(state)
          return { refresh: true }
        },
        cancel(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          const t = STRINGS[state.locale] ?? STRINGS.en
          state.requestSeq += 1
          state.busy = false
          state.error = null
          pushData(state)
          return [{ refresh: true }, { toast: t.cancelled }]
        },
        copy(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          const t = STRINGS[state.locale] ?? STRINGS.en
          const text = typeof state.result === 'string' ? state.result.trim() : ''
          if (text.length === 0) return { toast: t.errors.EMPTY }
          if (text.length > MAX_COPY_CHARS) {
            return { copy: text.slice(0, MAX_COPY_CHARS), toast: t.copiedTruncated }
          }
          return { copy: text, toast: t.copied }
        },
        insert(scope, event) {
          const state = getOrCreate(scope, event?.locale)
          const t = STRINGS[state.locale] ?? STRINGS.en
          const text = typeof state.result === 'string' ? state.result.trim() : ''
          if (text.length === 0) return { toast: t.errors.EMPTY }
          if (text.length > MAX_INSERT_CHARS) {
            return { copy: text.slice(0, MAX_COPY_CHARS), toast: t.insertTooLong }
          }
          return { insert: text, toast: t.inserted }
        },
      },
    })

    return () => {
      disposed = true
      offAction?.()
      offTool?.()
      offPanel?.()
      for (const key of [...sessions.keys()]) dropSession(key)
    }
  })
}

function scopeKey(scope) {
  return typeof scope?.sessionId === 'string' && scope.sessionId.length > 0
    ? `session:${scope.sessionId}`
    : 'global'
}

function pickLocale(locale) {
  return typeof locale === 'string' && locale.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

function supportsV2(caps) {
  if (!Array.isArray(caps?.components)) return false
  return caps.components.includes('form')
    && caps.components.includes('textField')
    && caps.components.includes('toggle')
    && caps.components.includes('segmented')
}

function toPanelData(state) {
  const form = {
    draft: truncateChars(state.draft, MAX_FIELD_CHARS),
    useContext: state.useContext !== false,
    summaryMode: state.summaryMode === 'local' ? 'local' : 'ai',
  }
  for (let index = 0; index < state.questions.length; index += 1) {
    form[`q${index}`] = truncateChars(state.answers[index] ?? '', MAX_ANSWER_CHARS)
  }
  return {
    form,
    view: state.view,
    busy: state.busy,
  }
}

function hasComponent(caps, name) {
  return Array.isArray(caps?.components) && caps.components.includes(name)
}

function wrapRoot(v2, children) {
  return v2
    ? { v: 2, accent: 'app', type: 'stack', children }
    : { type: 'stack', children }
}

function buildView(state, caps) {
  const locale = pickLocale(caps?.locale ?? state.locale)
  const t = STRINGS[locale] ?? STRINGS.en
  const v2 = supportsV2(caps)
  const children = []

  if (state.error) {
    children.push({ type: 'callout', text: truncateChars(state.error, MAX_TEXT_CHARS), tone: 'bad' })
  }

  const contextLine = formatContextLine(state, t)

  if (state.busy) {
    children.push({ type: 'callout', text: t.optimizing, tone: 'info' })
    if (state.draft.length > 0) {
      children.push({ type: 'text', text: truncateChars(state.draft, 600), tone: 'muted' })
    }
    children.push({
      type: 'actions',
      items: [{ label: t.cancel, action: 'cancel', icon: 'stop' }],
    })
    return wrapRoot(v2, children)
  }

  if (state.view === 'questions' && state.questions.length > 0) {
    children.push({ type: 'callout', text: v2 ? t.questionsHint : t.v1QuestionsHint, tone: 'info' })
    if (contextLine) children.push({ type: 'text', text: contextLine, tone: 'muted' })
    if (state.draft.length > 0) {
      if (v2 && hasComponent(caps, 'collapsible')) {
        children.push({
          type: 'collapsible',
          label: t.original,
          expanded: false,
          children: [{ type: 'text', text: truncateChars(state.draft, 600), tone: 'muted' }],
        })
      } else {
        children.push({ type: 'text', text: `${t.original}: ${truncateChars(state.draft, 400)}`, tone: 'muted' })
      }
    }
    if (v2) {
      const fields = state.questions.map((question, index) => ({
        type: 'textField',
        label: truncateChars(question, 180),
        bind: `data.form.q${index}`,
        maxLength: MAX_ANSWER_CHARS,
        placeholder: t.answerPlaceholder,
      }))
      children.push({
        type: 'form',
        submit: 'submitAnswers',
        submitLabel: t.continue,
        children: fields,
      })
    } else {
      children.push({
        type: 'list',
        items: state.questions.map(question => ({ title: truncateChars(question, 180) })),
      })
    }
    children.push({
      type: 'actions',
      items: [
        { label: t.skip, action: 'skip', icon: 'bolt', style: v2 ? 'plain' : 'primary' },
        { label: t.back, action: 'back', icon: 'edit' },
      ],
    })
    return wrapRoot(v2, children)
  }

  if (state.view === 'result' && state.result.length > 0) {
    const shapeLabel = state.shape === 'continue'
      ? t.shapeContinue
      : state.shape === 'fresh' ? t.shapeFresh : ''
    if (v2 && hasComponent(caps, 'badge') && shapeLabel) {
      children.push({ type: 'badge', text: shapeLabel, tone: 'info' })
    } else if (shapeLabel) {
      children.push({ type: 'text', text: shapeLabel, tone: 'muted' })
    }
    if (contextLine) children.push({ type: 'text', text: contextLine, tone: 'muted' })

    if (v2 && hasComponent(caps, 'codeBlock')) {
      children.push({ type: 'codeBlock', code: truncateChars(state.result, MAX_COPY_CHARS), language: 'markdown' })
    } else {
      children.push({ type: 'text', text: truncateChars(state.result, MAX_TEXT_CHARS) })
    }

    if (state.notes.length > 0) {
      if (v2 && hasComponent(caps, 'collapsible')) {
        children.push({
          type: 'collapsible',
          label: t.notes,
          expanded: true,
          children: [{
            type: 'list',
            items: state.notes.slice(0, 10).map(note => ({ title: truncateChars(String(note), 180) })),
          }],
        })
      } else {
        children.push({
          type: 'list',
          items: state.notes.slice(0, 10).map(note => ({ title: truncateChars(String(note), 180) })),
        })
      }
    }

    children.push({ type: 'callout', text: t.insertNote, tone: 'warn' })
    children.push({
      type: 'actions',
      items: [
        { label: t.copy, action: 'copy', icon: 'copy', style: 'primary' },
        { label: t.insert, action: 'insert', icon: 'paste' },
        { label: t.regenerate, action: 'regenerate', icon: 'regenerate' },
        { label: t.back, action: 'back', icon: 'edit' },
      ],
    })
    return wrapRoot(v2, children)
  }

  // Default: `edit` view.
  children.push({ type: 'text', text: t.subtitle, tone: 'muted' })
  if (contextLine) children.push({ type: 'text', text: contextLine, tone: 'muted' })

  if (v2) {
    children.push({
      type: 'form',
      submit: 'optimize',
      submitLabel: t.optimize,
      children: [
        {
          type: 'textField',
          label: t.inputLabel,
          bind: 'data.form.draft',
          multiline: true,
          maxLines: 6,
          maxLength: MAX_FIELD_CHARS,
          required: true,
          placeholder: t.placeholder,
        },
        {
          type: 'toggle',
          label: t.contextLabel,
          bind: 'data.form.useContext',
        },
        {
          type: 'segmented',
          label: t.contextMode,
          bind: 'data.form.summaryMode',
          options: [
            { label: t.contextAi, value: 'ai' },
            { label: t.contextLocal, value: 'local' },
          ],
        },
      ],
    })
    return wrapRoot(true, children)
  }

  children.push({ type: 'callout', text: t.v1Hint, tone: 'info' })
  if (state.draft.length > 0) {
    children.push({ type: 'text', text: truncateChars(state.draft, MAX_TEXT_CHARS) })
    children.push({
      type: 'actions',
      items: [{ label: t.optimize, action: 'optimize', icon: 'sparkle', style: 'primary' }],
    })
  }
  return wrapRoot(false, children)
}

function formatContextLine(state, t) {
  const meta = state.contextMeta
  if (state.useContext === false || !meta) return ''
  if (meta.available !== true) return t.contextEmpty
  const source = meta.summary === 'cached'
    ? t.summaryCached
    : meta.summary === 'local'
      ? t.summaryLocal
      : meta.summary === 'ai' ? t.summaryAi : ''
  const body = meta.budget == null
    ? t.contextUsedPlain
      .replace('{messages}', String(meta.messages))
      .replace('{chars}', String(meta.chars))
    : t.contextUsed
      .replace('{messages}', String(meta.messages))
      .replace('{chars}', String(meta.chars))
      .replace('{budget}', String(meta.budget))
  return (source ? `${source} · ` : '') + body + (meta.truncated === true ? t.contextTruncated : '')
}

function localizeError(payload, locale) {
  const t = STRINGS[locale] ?? STRINGS.en
  const code = typeof payload?.code === 'string' ? payload.code : 'UNKNOWN'
  if (code === 'MODEL' && typeof payload?.message === 'string' && payload.message.trim().length > 0) {
    return `${t.errors.MODEL} ${payload.message.trim()}`
  }
  return t.errors[code] ?? t.errors.UNKNOWN
}

function truncateChars(value, max) {
  const text = typeof value === 'string' ? value : ''
  const chars = Array.from(text)
  if (chars.length <= max) return text
  return chars.slice(0, Math.max(0, max - 1)).join('') + '…'
}
