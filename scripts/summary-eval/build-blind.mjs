#!/usr/bin/env node
/**
 * Summary eval, step 4: the blind ranking pages. blind.html has the taste bill's six summaries, blind-omnibus.html
 * the omnibus's, labelled A-F in a random order. The label key goes to blind-key.json / blind-omnibus-key.json and
 * is reused on a rebuild, so labels never move under a ranking already made.
 * Usage: node scripts/summary-eval/build-blind.mjs
 */
import { randomInt } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { bills, here, loadOutputs, parseSummary, runDir } from './lib.mjs'

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
/** Paragraphs and "- " bullets, as the site would show them; stray markdown headings become bold lines. */
function bodyHtml(body) {
  let html = ''
  let list = []
  const flush = () => { if (list.length) html += `<ul>${list.map((i) => `<li>${inline(i)}</li>`).join('')}</ul>`; list = [] }
  for (const line of body.split('\n').map((l) => l.trim())) {
    const bullet = /^[-*•]\s+(.*)/.exec(line)
    if (bullet) { list.push(bullet[1]); continue }
    if (!line) continue
    flush()
    html += /^#+\s/.test(line) ? `<p><strong>${inline(line.replace(/^#+\s*/, ''))}</strong></p>` : `<p>${inline(line)}</p>`
  }
  flush()
  return html
}

const outputs = loadOutputs()
for (const [role, name] of [['taste', 'blind'], ['omnibus', 'blind-omnibus']]) {
  const bill = bills.find((b) => b.role === role)
  const six = outputs.filter((o) => o.bill === bill.id)
  if (six.length !== 6) throw new Error(`${bill.id}: ${six.length} of 6 summaries are saved`)
  const keyFile = join(runDir, `${name}-key.json`)
  let key = existsSync(keyFile) ? JSON.parse(readFileSync(keyFile, 'utf8')) : null
  if (!key) {
    const order = [...six]
    for (let i = order.length - 1; i > 0; i -= 1) { const j = randomInt(i + 1); [order[i], order[j]] = [order[j], order[i]] }
    key = Object.fromEntries(order.map((o, i) => ['ABCDEF'[i], { model: o.model, prompt: o.prompt }]))
    writeFileSync(keyFile, JSON.stringify(key, null, 2))
  }
  const cards = Object.entries(key).map(([label, { model, prompt }]) => {
    const { headline, body } = parseSummary(six.find((o) => o.model === model && o.prompt === prompt).content)
    return `<article id="${label}"><header><span class="label">${label}</span><button type="button" class="rank" data-label="${label}">Tap to rank</button></header><h2>${esc(headline)}</h2>${bodyHtml(body)}</article>`
  }).join('\n')
  const info = JSON.parse(readFileSync(join(runDir, 'inputs', `${bill.id}.json`), 'utf8'))
  const [, , type, number] = /^(\d+)-([a-z]+)-(\d+)$/.exec(bill.id).map(String)
  const cite = `${{ s: 'S.', hr: 'H.R.' }[type]} ${number}`
  const html = readFileSync(join(here, 'blind-template.html'), 'utf8')
    .replace('{{BILL}}', () => `<a href="${bill.url}">${esc(`${cite}, ${info.title}`)}</a>`)
    .replace('{{CARDS}}', () => cards)
    .replaceAll('{{STORE}}', `rank-${basename(runDir)}-${bill.id}`)
  if (/muse|haiku|gemini|claude|anthropic|google|\bmeta\/|\bP[12]\b/i.test(html)) throw new Error(`${name}.html names a model or prompt`)
  writeFileSync(join(runDir, `${name}.html`), html)
  console.log(`${name}.html: ${Object.keys(key).length} summaries of ${cite}`)
}
