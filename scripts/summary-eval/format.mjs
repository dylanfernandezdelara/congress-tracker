#!/usr/bin/env node
/**
 * Summary eval: does each reply keep the shape the prompt asks for? Line 1 a headline of at most 10 words, a blank
 * line, then 3 to 5 bullets, each one sentence of at most 20 words, and nothing else. Replies are never fixed or cut.
 * Usage: node scripts/summary-eval/format.mjs   (writes format.json)
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadOutputs, runDir } from './lib.mjs'

/** A word is anything between spaces that holds a letter or digit, so a lone dash is not one. */
const words = (s) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
const ABBREVIATIONS = /\b(?:[A-Z]\.)+(?:(?:Con\.)?Res\.)?|\b(?:Rep|Sen|Dr|Mr|Ms|Mrs|St|No|vs|Inc|Jr|Sr)\./g
const sentences = (s) => s.replace(ABBREVIATIONS, (m) => m.replaceAll('.', '')).split(/[.!?]["”’)]*\s+(?=\S)/).length

export function checkFormat(content) {
  const lines = content.trim().split('\n').map((l) => l.trimEnd())
  const [headline, second, ...rest] = lines
  const bullets = lines.slice(1).filter((l) => /^- \S/.test(l)).map((l) => l.slice(2))
  const other = lines.slice(1).filter((l) => l && !/^- \S/.test(l))
  const violations = []
  const bad = (when, text) => { if (when) violations.push(text) }
  bad(/^- /.test(headline), 'no headline: the first line is a bullet')
  bad(words(headline) > 10, `headline has ${words(headline)} words`)
  bad(/^#|\*\*|^headline\b/i.test(headline), 'headline has a label or markdown')
  bad(second !== '', 'no blank line after the headline')
  bad(bullets.length < 3 || bullets.length > 5, `${bullets.length} bullets`)
  bullets.forEach((b, i) => {
    bad(words(b) > 20, `bullet ${i + 1} has ${words(b)} words`)
    bad(sentences(b) > 1, `bullet ${i + 1} has ${sentences(b)} sentences`)
    bad(/\*\*|__/.test(b), `bullet ${i + 1} has bold`)
  })
  other.forEach((l) => bad(true, `line outside the shape: "${l.trim().slice(0, 80)}"`))
  bad(rest.some((l, i) => !l && i < rest.length - 1), 'blank lines between bullets')
  return { headlineWords: words(headline), bullets: bullets.length, bulletWords: bullets.map(words), words: words(content), violations }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const results = loadOutputs().map((o) => ({ key: o.key, bill: o.bill, model: o.model, prompt: o.prompt, ...checkFormat(o.content) }))
  writeFileSync(join(runDir, 'format.json'), JSON.stringify(results, null, 2))
  console.log(`${results.length} outputs, ${results.filter((r) => !r.violations.length).length} fully in shape`)
}
