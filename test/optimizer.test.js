import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import { apply } from '@tick47/dsh-prompt-optimizer'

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
  apply({
    get: name => services[name],
    effect: register => t.after(register()),
    inject() {},
    webServer: { register: definition => { route = definition } },
  }, { provider: 'test-provider', model: 'test-model' })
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
