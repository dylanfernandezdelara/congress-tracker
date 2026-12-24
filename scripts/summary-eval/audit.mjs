#!/usr/bin/env node
/**
 * Summary eval, step 3: the mechanical fact pass. Pulls every number, amount, date and name out of each summary and
 * looks for it in that bill's input. "flag" means not found as written; a person then reads each one against the
 * source and records it in verdicts.json (supported / wrong / not in source). A match only shows the figure exists somewhere in
 * the text, not that the sentence uses it correctly, so matches come with the sentence and the source around them.
 *
 * Writes audit.json and audit.md. Usage: node scripts/summary-eval/audit.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { here, loadOutputs, runDir } from './lib.mjs'

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const MONTH = `(?:${MONTHS.join('|')})`
const SCALE = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 }
const squash = (s) => s.replace(/[‐-―]/g, '-').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()

/** Figures and names in a text, each with a way to test it against the source. */
function claims(text) {
  const out = new Map()
  let rest = text
  const take = (re, kind, make) => { rest = rest.replace(re, (m, ...g) => { out.set(`${kind}:${m}`, { kind, text: m, ...make(m, g) }); return ' ¦ ' }) }
  take(new RegExp(`\\b${MONTH} \\d{1,2}(?:, \\d{4})?\\b`, 'g'), 'date', (m) => ({ literal: m }))
  take(new RegExp(`\\b${MONTH} \\d{4}\\b`, 'g'), 'date', (m) => ({ literal: m }))
  take(/\$?\d[\d,]*(?:\.\d+)?(?: (?:thousand|million|billion|trillion))?/gi, 'number', (m) => {
    const [, n, scale] = /\$?([\d,.]+?)[,.]?(?: (\w+))?$/.exec(m)
    return { value: Number(n.replace(/,/g, '')) * (SCALE[scale?.toLowerCase()] ?? 1), rounded: Boolean(scale) }
  })
  take(new RegExp(`\\b(?:${WORDS.slice(2).join('|')})\\b`, 'gi'), 'number', (m) => ({ value: WORDS.indexOf(m.toLowerCase()) }))
  take(/\b(?:[A-Z][\w'.]*[a-z]\w*)(?:(?: (?:of|the|for|and|on))* [A-Z][\w'.]*)+/g, 'name', (m) => ({ literal: m }))
  return [...out.values()]
}

function sourceIndex(source) {
  const values = new Map()
  for (const m of source.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
    const v = Number(m[0].replace(/,/g, ''))
    if (!values.has(v)) values.set(v, m.index)
  }
  for (const m of source.matchAll(new RegExp(`\\b(${WORDS.join('|')})\\b`, 'gi'))) {
    const v = WORDS.indexOf(m[0].toLowerCase())
    if (!values.has(v)) values.set(v, m.index)
  }
  return values
}
/** Position in the source, or -1. "$1.64 billion" matches 1,641,570,000 because it rounds to it. */
function find(claim, source, lower, values) {
  if (claim.literal) {
    const at = lower.indexOf(claim.literal.toLowerCase())
    if (at >= 0 || claim.kind !== 'date') return at
    // The metadata writes dates as 2026-12-18.
    const [month, day, year] = claim.literal.replace(',', '').split(' ')
    if (!year) return -1
    return source.indexOf(`${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`)
  }
  if (values.has(claim.value)) return values.get(claim.value)
  if (claim.rounded) for (const [v, at] of values) if (Math.abs(v - claim.value) <= claim.value * 0.01) return at
  return -1
}

const sources = {}
const results = loadOutputs().map((o) => {
  const s = (sources[o.bill] ??= (() => {
    const source = squash(readFileSync(join(runDir, 'inputs', `${o.bill}.txt`), 'utf8'))
    return { source, lower: source.toLowerCase(), values: sourceIndex(source) }
  })())
  const key = JSON.parse(readFileSync(join(here, 'answer-keys', `${o.bill}.json`), 'utf8'))
  const text = squash(o.content.replace(/\*\*/g, ''))
  const sentences = o.content.split(/(?<=[.!?])\s+|\n+/).map(squash).filter(Boolean)
  const has = (item) => (item.hint ? new RegExp(item.hint, 'i').test(text) : null)
  return {
    key: o.key, bill: o.bill, model: o.model, prompt: o.prompt, words: text.split(' ').length, finish: o.finish,
    claims: claims(text).map((c) => {
      const at = find(c, s.source, s.lower, s.values)
      return { kind: c.kind, text: c.text, status: at >= 0 ? 'found' : 'flag', sentence: sentences.find((x) => x.includes(c.text)) ?? '', source: at >= 0 ? s.source.slice(Math.max(0, at - 70), at + 90) : null }
    }),
    // Hints only: a keyword is present. Whether the fact was really told is recorded in verdicts.json.
    sponsorNamed: has(key.sponsor),
    effectiveHints: key.effective.map((e) => ({ fact: e.fact, hint: has(e) })),
    buriedHints: key.buried.map((b) => ({ fact: b.fact, hint: has(b) })),
  }
})
writeFileSync(join(runDir, 'audit.json'), JSON.stringify(results, null, 2))
writeFileSync(join(runDir, 'audit.md'), results.map((r) => [
  `## ${r.key} (${r.words} words, finish ${r.finish})`,
  `Sponsor named: ${r.sponsorNamed}`,
  ...r.claims.map((c) => `- ${c.status === 'flag' ? '**FLAG**' : 'found'} ${c.kind} "${c.text}" in: ${c.sentence}${c.source ? `\n  - source: …${c.source}…` : ''}`),
  'Buried facts (keyword hint only):', ...r.buriedHints.map((b, i) => `- ${b.hint ? 'maybe' : 'no'} ${i + 1}. ${b.fact}`),
].join('\n')).join('\n\n'))
console.log(`${results.length} outputs, ${results.flatMap((r) => r.claims).length} figures and names, ${results.flatMap((r) => r.claims).filter((c) => c.status === 'flag').length} flagged to read by hand`)
