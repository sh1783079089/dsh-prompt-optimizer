import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import * as plugin from '@tick47/dsh-prompt-optimizer'
const { apply, Config } = plugin

const optimized = JSON.stringify({
  status: 'optimized',
  shape: 'continue',
  prompt: 'Deliver the report in Markdown.',
})

function turn(role, kind, text) {
  return { role, source: { kind }, content: [{ type: 'text', text }] }
}

function optimizer(t, { history = [], reply = optimized } = {}) {
  const calls = []
  const session = { deriveMessages: () => history }
  const services = {
    sessions: { get: id => id === 'test-session' ? session : undefined },
    llm: {
      async prepareCall(config) {
        return {
          config,
          async *stream(options) {
            calls.push(options)
            const text = config.maxTokens === 800 ? 'The user chose Markdown.' : reply
            yield { type: 'text-delta', text }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  let route
  const webServer = { register: definition => { route = definition } }
  const rootCtx = {
    get: name => services[name],
    effect: register => t.after(register()),
    // Simulate Cordis v4 strict property guard: touching ctx.webServer without inject throws.
    get webServer() {
      throw new Error('cannot get property "webServer" without inject')
    },
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('webServer')) {
        callback({
          get: name => services[name],
          effect: register => t.after(register()),
          webServer,
        })
      }
    },
  }
  apply(rootCtx, { provider: 'test-provider', model: 'test-model' })
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/prompt-optimizer/optimize')

  async function post(fields = {}) {
    const request = Readable.from([Buffer.from(JSON.stringify({
      draft: 'Use Markdown instead.',
      sessionId: 'test-session',
      ...fields,
    }))])
    request.method = 'POST'
    let status
    let payload
    await route.handler(request, {
      writeHead(code) { status = code },
      end(body) { payload = JSON.parse(body) },
    })
    return { status, payload }
  }

  return { post, calls }
}

function contextSent(call) {
  const input = call.messages[0].content[0].text
  return JSON.parse(input.slice(input.indexOf('\n') + 1)).conversation
}

test('a long turn within the budget keeps its text and skips summary', async t => {
  const text = 'x'.repeat(1_200)
  const { post, calls } = optimizer(t, { history: [
    turn('user', 'user', text),
    turn('user', 'tool', 'Tool-generated text'),
    turn('user', 'compact-checkpoint', 'Checkpoint text'),
    turn('assistant', 'model', 'The report is ready.'),
  ] })

  const { status, payload } = await post()
  assert.equal(status, 200)
  assert.equal(payload.context.truncated, false)
  assert.equal(payload.context.messages, 2)
  assert.equal(calls.length, 1)
  assert.equal(contextSent(calls[0]), 'User: ' + text + '\nAssistant: The report is ready.')
})

test('summary and local compression retain the latest user turn', async t => {
  const latest = 'Deliver the report in Markdown.'
  const { post, calls } = optimizer(t, { history: [
    turn('user', 'user', 'Draft a report.'),
    turn('user', 'user', latest),
    ...Array.from({ length: 8 }, () => turn('assistant', 'model', 'x'.repeat(1_200))),
  ] })

  const local = await post({ summaryMode: 'local' })
  const fresh = await post()
  const cached = await post()
  assert.deepEqual([local, fresh, cached].map(result => result.payload.context.summary), ['local', 'ai', 'cached'])
  assert.deepEqual(calls.map(call => call.maxTokens), [2_000, 800, 2_000, 2_000])
  assert.ok(calls[1].messages[0].content[0].text.includes(latest))
  for (const call of [calls[0], calls[2], calls[3]]) {
    const context = contextSent(call)
    assert.ok(context.includes(latest))
    assert.ok(context.length <= 6_000)
  }
})

test('clarifying questions are accepted only in the initial request', async t => {
  const reply = JSON.stringify({ status: 'questions', questions: ['Who is the audience?'] })
  const { post } = optimizer(t, { reply })
  const initial = await post()
  assert.equal(initial.status, 200)
  assert.equal(initial.payload.stage, 'questions')
  for (const fields of [{ force: true }, { answers: [{ question: 'Audience?', answer: 'Maintainers' }] }]) {
    const rejected = await post(fields)
    assert.equal(rejected.status, 502)
    assert.equal(rejected.payload.code, 'UNREADABLE')
  }
})

test('an optimized result requires a prompt', async t => {
  const { post } = optimizer(t, { reply: '{"status":"optimized"}' })
  const { status, payload } = await post()
  assert.equal(status, 502)
  assert.equal(payload.code, 'UNREADABLE')
})

function dshGoHost(t, { history = [], replies = [optimized] } = {}) {
  let replyIndex = 0
  const calls = []
  const refreshes = []
  const handlers = new Map()
  const panels = new Map()
  const session = { deriveMessages: () => history }
  const services = {
    sessions: { get: id => id === 'test-session' ? session : undefined },
    llm: {
      async prepareCall(config) {
        return {
          config,
          async *stream(options) {
            calls.push(options)
            const current = replies[Math.min(replyIndex, replies.length - 1)]
            if (config.maxTokens !== 800) replyIndex += 1
            const text = config.maxTokens === 800 ? 'The user chose Markdown.' : current
            yield { type: 'text-delta', text }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const dshGo = {
    v: 1,
    bridge: 'test',
    on(id, handler) {
      handlers.set(id, handler)
      return () => handlers.delete(id)
    },
    panel(id, def) {
      panels.set(id, def)
      return () => panels.delete(id)
    },
    refresh(id, scope) {
      refreshes.push({ id, scope })
    },
  }
  const ctx = {
    get: name => services[name],
    effect: register => {
      const dispose = register()
      if (typeof dispose === 'function') t.after(dispose)
      return dispose
    },
    inject(deps, callback) {
      if (Array.isArray(deps) && deps.includes('dshGo')) {
        callback({ ...ctx, dshGo })
      }
    },
  }
  apply(ctx, { provider: 'test-provider', model: 'test-model' })
  return { handlers, panels, refreshes, calls }
}

const V2_CAPS = {
  protocol: 1,
  app: '2.0.0',
  locale: 'zh-CN',
  surfaces: ['composer.actions', 'panels'],
  components: ['stack', 'text', 'callout', 'list', 'actions', 'form', 'textField', 'toggle', 'segmented', 'badge', 'codeBlock'],
}

async function flushAsync() {
  for (let i = 0; i < 10; i += 1) {
    await new Promise(resolve => setImmediate(resolve))
  }
}

test('dsh-go composer action opens sheet and auto-optimizes non-empty draft', async t => {
  const { handlers, panels, refreshes, calls } = dshGoHost(t)
  assert.ok(handlers.has('optimize'))
  assert.ok(handlers.has('optimize-tool'))
  assert.ok(panels.has('optimizer'))

  const emitted = []
  const panel = panels.get('optimizer')
  const stop = panel.data({ sessionId: 'test-session' }, data => emitted.push(data), { protocol: 1, locale: 'zh-CN' })
  t.after(stop)

  const effect = handlers.get('optimize')(
    { sessionId: 'test-session', draft: 'Use Markdown instead.' },
    { surface: 'composer.actions', id: 'optimize', locale: 'zh-CN' },
  )
  assert.deepEqual(effect, { open: 'panel:optimizer' })

  const busyView = panel.view({ sessionId: 'test-session' }, V2_CAPS)
  assert.equal(busyView.v, 2)
  assert.equal(busyView.children[0].type, 'callout')

  await flushAsync()
  assert.equal(calls.length, 1)
  assert.ok(refreshes.some(item => item.id === 'optimizer'))
  assert.equal(emitted.at(-1).view, 'result')

  const resultView = panel.view({ sessionId: 'test-session' }, V2_CAPS)
  assert.equal(resultView.v, 2)
  assert.ok(resultView.children.some(node => node.type === 'codeBlock' && node.code === 'Deliver the report in Markdown.'))
  assert.ok(resultView.children.some(node => node.type === 'callout' && node.tone === 'warn' && node.text.includes('暂不支持原地替换')))

  const copied = panel.actions.copy({ sessionId: 'test-session' }, { locale: 'zh-CN' })
  assert.equal(copied.copy, 'Deliver the report in Markdown.')
  const inserted = panel.actions.insert({ sessionId: 'test-session' }, { locale: 'zh-CN' })
  assert.equal(inserted.insert, 'Deliver the report in Markdown.')
})

test('dsh-go empty draft opens edit form and supports questions -> answers -> result', async t => {
  const questionsReply = JSON.stringify({ status: 'questions', questions: ['Who is the audience?'] })
  const { handlers, panels } = dshGoHost(t, { replies: [questionsReply, optimized] })
  const panel = panels.get('optimizer')

  const effect = handlers.get('optimize')(
    { sessionId: 'test-session', draft: '   ' },
    { surface: 'composer.actions', id: 'optimize', locale: 'en-US' },
  )
  assert.deepEqual(effect, { open: 'panel:optimizer' })

  const editView = panel.view({ sessionId: 'test-session' }, { ...V2_CAPS, locale: 'en-US' })
  assert.equal(editView.v, 2)
  assert.ok(editView.children.some(node => node.type === 'form' && node.submit === 'optimize'))

  const submitRes = panel.actions.optimize(
    { sessionId: 'test-session' },
    { locale: 'en-US', value: { values: { 'data.form.draft': 'Write release notes.', 'data.form.useContext': true, 'data.form.summaryMode': 'local' } } },
  )
  assert.deepEqual(submitRes, { refresh: true })
  await flushAsync()

  const questionsView = panel.view({ sessionId: 'test-session' }, { ...V2_CAPS, locale: 'en-US' })
  assert.ok(questionsView.children.some(node => node.type === 'form' && node.submit === 'submitAnswers'))

  panel.actions.submitAnswers(
    { sessionId: 'test-session' },
    { locale: 'en-US', value: { values: { 'data.form.q0': 'Maintainers' } } },
  )
  await flushAsync()

  const resultView = panel.view({ sessionId: 'test-session' }, { ...V2_CAPS, locale: 'en-US' })
  assert.ok(resultView.children.some(node => node.type === 'codeBlock' && node.code === 'Deliver the report in Markdown.'))
})

test('dsh-go falls back to copy when insert exceeds 2000 chars and degrades to v1 view on older apps', async t => {
  const longPrompt = 'a'.repeat(2_500)
  const { handlers, panels } = dshGoHost(t, {
    replies: [JSON.stringify({ status: 'optimized', shape: 'fresh', prompt: longPrompt })],
  })
  const panel = panels.get('optimizer')
  handlers.get('optimize')(
    { sessionId: 'test-session', draft: 'Expand this.' },
    { surface: 'composer.actions', id: 'optimize', locale: 'en-US' },
  )
  await flushAsync()

  const insertFallback = panel.actions.insert({ sessionId: 'test-session' }, { locale: 'en-US' })
  assert.equal(insertFallback.insert, undefined)
  assert.equal(insertFallback.copy, longPrompt)

  const v1View = panel.view({ sessionId: 'test-session' }, { protocol: 1, app: '1.0.0', locale: 'en-US', surfaces: ['panels'], components: ['stack', 'text', 'callout', 'list', 'actions'] })
  assert.equal(v1View.v, undefined)
  assert.equal(v1View.type, 'stack')
})

test('host exports Cordis v4 compatible inject and Schemastery union/const Config for dsh-go settings', () => {
  assert.equal(plugin.inject, undefined)

  // Verify live Config.dict runtime shape (walked directly by @deepseek-ai/dsh-settings volatileForm).
  for (const [key, field] of Object.entries(Config.dict)) {
    assert.equal(typeof field.toJSON, 'function', `${key} should expose toJSON()`)
    assert.equal(field.meta.volatile, true, `${key} should be volatile`)
    if (field.type === 'union') {
      assert.ok(Array.isArray(field.list) && field.list.length === 3, `${key} union must expose list`)
      for (const item of field.list) {
        assert.equal(item.type, 'const')
        assert.equal(item.meta.volatile, true)
        assert.equal(typeof item.toJSON, 'function')
      }
    }
  }

  const json = Config.toJSON()
  assert.equal(json.uid, 0)
  const root = json.refs[0]
  assert.equal(root.type, 'object')

  for (const key of ['modelMode', 'contextDefault', 'summaryMode']) {
    const node = json.refs[root.dict[key]]
    assert.equal(node.type, 'union')
    assert.equal(node.meta.volatile, true)
    assert.ok(Array.isArray(node.list) && node.list.length === 3)
    for (const ref of node.list) {
      const choice = json.refs[ref]
      assert.equal(choice.type, 'const')
      assert.equal(choice.meta.volatile, true)
      assert.equal(typeof choice.value, 'string')
      assert.ok(choice.meta.description.zh && choice.meta.description.en)
    }
  }

  const budget = json.refs[root.dict.maxContextChars]
  assert.equal(budget.type, 'number')
  assert.equal(budget.meta.max, 24_000)

  const validated = Config['~standard'].validate({ modelMode: 'conversation', summaryMode: 'local', maxContextChars: 12_000 })
  assert.equal(validated.issues, undefined)
  assert.equal(validated.value.modelMode.get(), 'conversation')
  assert.equal(validated.value.maxContextChars.get(), 12_000)
})
