#!/usr/bin/env node
/**
 * Summary eval, step 5: the measured tables, one per measure. Costs and tokens come from the saved outputs; the
 * fact columns come from verdicts.json, which a person fills in after reading audit.md against the source:
 *   { "<bill>__<model>__<prompt>": { "wrong": [".."], "notInSource": [".."], "supported": 3,
 *       "sponsor": "right|wrong|absent", "effective": "right|wrong|absent|none to state", "buried": [1, 4], "main": "yes|partly|no" } }
 * `buried` lists the answer-key facts told, by number; `main` is whether bills.json's `main` point is in it. Writes tables.md, to paste into results.md.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkFormat } from './format.mjs'
import { bills, here, loadOutputs, MODELS, parseSummary, runDir } from './lib.mjs'

const outputs = loadOutputs()
const file = join(runDir, 'verdicts.json')
const verdicts = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
const combos = Object.keys(MODELS).flatMap((model) => ['P1', 'P2'].map((prompt) => ({ model, prompt })))
const of = ({ model, prompt }) => outputs.filter((o) => o.model === model && o.prompt === prompt)
const name = ({ model, prompt }) => `${model} + ${prompt}`
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN)
const table = (title, head, rows) => `### ${title}\n\n| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`
const read = (o) => verdicts[o.key]
const count = (os, f) => (os.every(read) ? os.reduce((n, o) => n + f(read(o)), 0) : 'unread')
const buriedTotal = (id) => JSON.parse(readFileSync(join(here, 'answer-keys', `${id}.json`), 'utf8')).buried.length
const ordinary = bills.filter((b) => !['taste', 'omnibus'].includes(b.role)).map((b) => b.id)
const omnibus = bills.find((b) => b.role === 'omnibus').id

const tables = [
  table('Shape', ['Model + prompt', 'Fully in shape', 'Violations', 'Mean words', 'Longest bullet', 'Longest headline'], combos.map((c) => {
    const f = of(c).map((o) => checkFormat(o.content))
    return [name(c), `${f.filter((x) => !x.violations.length).length} of ${f.length}`, f.reduce((n, x) => n + x.violations.length, 0), Math.round(mean(f.map((x) => x.words))), Math.max(...f.flatMap((x) => x.bulletWords)), Math.max(...f.map((x) => x.headlineWords))]
  })),
  table('Main point told', ['Model + prompt', 'Yes', 'Partly', 'No'], combos.map((c) => [name(c), ...['yes', 'partly', 'no'].map((v) => count(of(c), (r) => Number(r.main === v)))])),
  table('Facts', ['Model + prompt', 'Outputs', 'Wrong', 'Not in source', 'Sponsor right / wrong / absent', 'Effective date right / wrong / absent'], combos.map((c) => {
    const os = of(c)
    const tally = (field) => ['right', 'wrong', 'absent'].map((v) => count(os, (r) => Number(r[field] === v))).join(' / ')
    return [name(c), os.length, count(os, (r) => r.wrong.length), count(os, (r) => r.notInSource.length), tally('sponsor'), tally('effective')]
  })),
  table('Buried facts told', ['Model + prompt', ...bills.map((b) => `${b.role} (of ${buriedTotal(b.id)})`), 'All'], combos.map((c) => {
    const os = of(c)
    return [name(c), ...bills.map((b) => count(os.filter((o) => o.bill === b.id), (r) => r.buried.length)), count(os, (r) => r.buried.length)]
  })),
  table('Omnibus, whole text in one call', ['Model + prompt', 'Tokens in', 'Tokens out', 'of which reasoning', 'Cost', 'Seconds', 'Finish', 'Buried facts'], combos.map((c) => {
    const o = of(c).find((x) => x.bill === omnibus)
    return o ? [name(c), o.promptTokens, o.completionTokens, o.reasoningTokens ?? 'n/a', `$${o.cost.toFixed(4)}`, Math.round(o.latencyMs / 1000), o.finish, read(o)?.buried.length ?? 'unread'] : [name(c), 'missing', '', '', '', '', '', '']
  })),
  table('Cost and length', ['Model + prompt', 'All 6 bills', 'Mean, 4 ordinary bills', 'Per 1,000 ordinary bills', 'Mean tokens in / out (ordinary)', 'Mean words (ordinary)', 'Mean seconds (ordinary)'], combos.map((c) => {
    const os = of(c)
    const small = os.filter((o) => ordinary.includes(o.bill))
    const cost = mean(small.map((o) => o.cost))
    const words = small.map((o) => { const { headline, body } = parseSummary(o.content); return `${headline} ${body}`.split(/\s+/).length })
    return [name(c), `$${os.reduce((n, o) => n + o.cost, 0).toFixed(4)}`, `$${cost.toFixed(5)}`, `$${(cost * 1000).toFixed(2)}`, `${Math.round(mean(small.map((o) => o.promptTokens)))} / ${Math.round(mean(small.map((o) => o.completionTokens)))}`, Math.round(mean(words)), Math.round(mean(small.map((o) => o.latencyMs)) / 1000)]
  })),
]
writeFileSync(join(runDir, 'tables.md'), tables.join('\n'))
console.log(tables.join('\n'))
