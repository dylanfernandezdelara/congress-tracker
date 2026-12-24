/**
 * The two system prompts under test. Each model is run with each one; the user message is the same for both
 * (the site's metadata for the bill, then its full text). The output shape is shared so readers compare writing,
 * not layout.
 */
const SHAPE = `Write a headline on the first line, with no label or markdown. Leave a blank line, then write the body: short paragraphs of plain prose, with a few "- " bullets if they help. No subheadings. About 120–200 words; go longer only for a huge bill that covers many subjects.`

const GUARDRAILS = `Use only what the bill text and the details above it say. Never change or invent a number, date or name. Describe; never judge.`

export const PROMPTS = {
  P1: `Explain this bill to someone who has never heard of it. Explain it extremely bottoms up, in a simple way that is easy to understand. They should finish it feeling: wow, I really get it.

${GUARDRAILS}

${SHAPE}`,

  P2: `Explain this bill in plain English to someone who has never heard of it, building up from the basics so that each sentence makes the next one easy.

Go in this order, skipping any step the bill gives you nothing for:
1. What is true today, as far as the bill shows it.
2. What this bill changes.
3. Who it touches.
4. How much money, and when it takes effect.
5. Anything important buried deep in the text that a reader would want to know.

${GUARDRAILS}

${SHAPE}`,
}
