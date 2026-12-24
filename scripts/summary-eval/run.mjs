#!/usr/bin/env node
/**
 * Summary eval, step 2: 6 bills x 3 models x 2 prompts, one OpenRouter call each, the whole bill in the call.
 *
 *   node scripts/summary-eval/run.mjs --dry-run    plan and estimated cost; no key needed, no paid call
 *   node scripts/summary-eval/run.mjs              paid run (OPENROUTER_API_KEY); finished outputs are skipped
 *   node scripts/summary-eval/run.mjs --stub       placeholder replies, to test the later steps (EVAL_DATE=stub)
 *
 * Every call is written to ledger.jsonl with its billed cost. A call starts only if what is spent, plus the worst
 * case of every call in flight, plus its own worst case, stays under the cap. Nothing is retried automatically.
 * Settings are the same for all models: the same output limit, no temperature (Haiku 5.5 does not accept one), and
 * no reasoning setting, so each model reasons at its provider default.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bills, MODELS, runDir } from './lib.mjs'
import { PROMPTS } from './prompts.mjs'

const CAP_USD = 1.8 // round 2's share of the $3 total; round 1 spent $1.19
const MAX_TOKENS = 32_000 // reasoning counts against it; smaller caps gave empty replies in earlier evals
const CONCURRENCY = 6
const CHARS_PER_TOKEN = 4 // for the expected cost; the two long bills measure about 5 with a GPT tokenizer
const CHARS_PER_TOKEN_WORST = 3 // for the worst case, since each model has its own tokenizer
const EXPECTED_OUTPUT = 4_000 // reasoning included; a guess, used only for the "expected" column
const API = 'https://openrouter.ai/api/v1'

const dryRun = process.argv.includes('--dry-run')
const stub = process.argv.includes('--stub')
if (stub && process.env.EVAL_DATE !== 'stub') throw new Error('--stub needs EVAL_DATE=stub, so placeholders never mix with real outputs')

const outDir = join(runDir, 'outputs')
const ledger = join(runDir, 'ledger.jsonl')
mkdirSync(outDir, { recursive: true })

const catalog = (await (await fetch(`${API}/models`)).json()).data
const pricing = Object.fromEntries(Object.values(MODELS).map((id) => {
  const m = catalog.find((x) => x.id === id)
  if (!m) throw new Error(`${id} is not on OpenRouter`)
  return [id, m]
}))
/** Cost at list price; a model may charge more for the whole call above a prompt size (Haiku 5.5 over 100k). */
function price(id, promptTokens, outputTokens) {
  const p = pricing[id].pricing
  const tier = (p.overrides ?? []).filter((o) => promptTokens >= o.min_prompt_tokens).at(-1) ?? p
  return promptTokens * Number(tier.prompt) + outputTokens * Number(tier.completion)
}

const jobs = bills.flatMap((bill) => {
  const user = readFileSync(join(runDir, 'inputs', `${bill.id}.txt`), 'utf8')
  return Object.entries(MODELS).flatMap(([name, id]) => Object.keys(PROMPTS).map((prompt) => {
    const tokens = Math.ceil((user.length + PROMPTS[prompt].length) / CHARS_PER_TOKEN)
    return {
      key: `${bill.id}__${name}__${prompt}`, bill: bill.id, role: bill.role, name, id, prompt, user, tokens,
      expected: price(id, tokens, EXPECTED_OUTPUT), worst: price(id, Math.ceil((user.length + PROMPTS[prompt].length) / CHARS_PER_TOKEN_WORST), MAX_TOKENS),
    }
  }))
})
const todo = jobs.filter((j) => !existsSync(join(outDir, `${j.key}.json`)))
let spent = existsSync(ledger) ? readFileSync(ledger, 'utf8').trim().split('\n').filter(Boolean).reduce((n, l) => n + JSON.parse(l).cost, 0) : 0

const usd = (n) => `$${n.toFixed(4)}`
for (const j of todo) console.log(`${j.key.padEnd(44)} ~${String(j.tokens).padStart(7)} in  expected ${usd(j.expected)}  worst ${usd(j.worst)}`)
for (const id of Object.values(MODELS)) console.log(`${id}: reasoning default "${pricing[id].reasoning?.default_effort ?? 'none'}", context ${pricing[id].context_length}`)
console.log(`\n${todo.length} of ${jobs.length} calls to make. Expected ${usd(todo.reduce((n, j) => n + j.expected, 0))}, worst case ${usd(todo.reduce((n, j) => n + j.worst, 0))}, already spent ${usd(spent)}, cap ${usd(CAP_USD)}.`)
if (dryRun) process.exit(0)

const KEY = process.env.OPENROUTER_API_KEY
if (!stub) {
  const check = await fetch(`${API}/key`, { headers: { Authorization: `Bearer ${KEY}` } })
  if (!check.ok) { console.error(`OPENROUTER_API_KEY refused: HTTP ${check.status}. No call was made.`); process.exit(1) }
}

/** Streamed, so a slow reasoning model never hits Node's five-minute wait for response headers. */
async function call(job) {
  const res = await fetch(`${API}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15 * 60_000),
    body: JSON.stringify({
      model: job.id, max_tokens: MAX_TOKENS, stream: true, usage: { include: true },
      messages: [{ role: 'system', content: PROMPTS[job.prompt] }, { role: 'user', content: job.user }],
    }),
  })
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`), { unbilled: res.status < 500 && res.status !== 408 })
  const out = { content: '', finish: null, model: null, provider: null, generation: null, usage: null }
  let buffer = ''
  const decoder = new TextDecoder()
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.startsWith('data: ') || line === 'data: [DONE]') continue
      const event = JSON.parse(line.slice(6))
      if (event.error) throw new Error(`stream error: ${JSON.stringify(event.error).slice(0, 300)}`)
      out.model = event.model ?? out.model
      out.provider = event.provider ?? out.provider
      out.generation = event.id ?? out.generation
      out.usage = event.usage ?? out.usage
      out.content += event.choices?.[0]?.delta?.content ?? ''
      out.finish = event.choices?.[0]?.finish_reason ?? out.finish
    }
  }
  if (typeof out.usage?.cost !== 'number') throw new Error('the reply carried no billed cost')
  return out
}
const placeholder = (job) => ({
  content: `STUB headline ${job.name.length}${job.prompt === 'P1' ? 'x' : 'y'}: placeholder text, not a summary\n\nThis is placeholder text to test the page. It says nothing about the bill.\n\n- A stub bullet with **bold** & <angle> marks\n- Stub figures: $22.5 million, 20 percent, July 1, 2029, $999\n\nA last stub paragraph.`,
  finish: 'stop', model: 'stub', provider: 'stub', generation: 'stub',
  usage: { prompt_tokens: job.tokens, completion_tokens: 300, completion_tokens_details: { reasoning_tokens: 0 }, cost: 0 },
})

let reserved = 0
let inFlight = 0
let stopped = false
let failures = 0
async function worker(queue) {
  for (let job = queue.shift(); job && !stopped; job = queue.shift()) {
    // No room beside the calls in flight: wait for them to settle to their real cost. No room without them: stop.
    while (inFlight > 0 && spent + reserved + job.worst > CAP_USD) await new Promise((r) => setTimeout(r, 200))
    if (stopped) return
    if (spent + job.worst > CAP_USD) { stopped = true; console.error(`STOP before ${job.key}: it could pass the ${usd(CAP_USD)} cap.`); return }
    reserved += job.worst
    inFlight += 1
    const started = Date.now()
    const entry = { key: job.key, at: new Date().toISOString() }
    try {
      const r = stub ? placeholder(job) : await call(job)
      const u = r.usage
      Object.assign(entry, {
        cost: u.cost, latencyMs: Date.now() - started, finish: r.finish, answeredBy: r.model, provider: r.provider, generation: r.generation,
        promptTokens: u.prompt_tokens, completionTokens: u.completion_tokens, reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? null,
      })
      const file = r.content.trim() ? outDir : runDir
      if (!r.content.trim()) failures += 1
      writeFileSync(join(file, `${r.content.trim() ? '' : 'EMPTY-'}${job.key}.json`), JSON.stringify({ bill: job.bill, role: job.role, model: job.name, modelId: job.id, prompt: job.prompt, maxTokens: MAX_TOKENS, temperature: 'not sent', reasoning: `provider default (${pricing[job.id].reasoning?.default_effort ?? 'none'})`, ...entry, usage: u, content: r.content }, null, 2))
      console.log(`${job.key.padEnd(44)} ${String(u.prompt_tokens).padStart(7)} in ${String(u.completion_tokens).padStart(6)} out  ${usd(u.cost)}  ${((Date.now() - started) / 1000).toFixed(0)}s  ${r.finish}${r.content.trim() ? '' : '  EMPTY'}`)
    } catch (err) {
      failures += 1
      // What a broken call cost is unknown, so the ledger carries its worst case.
      Object.assign(entry, { cost: err.unbilled ? 0 : job.worst, assumed: !err.unbilled, error: err.message })
      console.error(`${job.key} FAILED ${err.message}`)
    }
    appendFileSync(ledger, `${JSON.stringify(entry)}\n`)
    inFlight -= 1
    reserved = inFlight ? reserved - job.worst : 0
    spent += entry.cost
  }
}
if (!stub) writeFileSync(join(runDir, 'prompts.json'), JSON.stringify(PROMPTS, null, 2))
const queue = [...todo]
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(queue)))
console.log(`\nSpent ${usd(spent)} of ${usd(CAP_USD)}. ${failures} failed or empty.`)
process.exitCode = failures || stopped ? 1 : 0
