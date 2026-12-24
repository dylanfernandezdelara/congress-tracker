/**
 * The two system prompts under test (round 2: a headline and 3 to 5 short bullets). Each model is run with each one;
 * the user message is the same for both (the site's metadata for the bill, then its full text). Round 1's prompts
 * asked for 120-200 words of prose, which Dylan rejected as far too long; they are in this file's git history.
 */
export const PROMPTS = {
  P1: `Explain this bill to someone who has never heard of it, so simply that anyone could read it and get the gist. Explain it bottoms up. They should finish it feeling: wow, I really get it.

Write a headline of at most 10 words on the first line, with no label or markdown. Leave a blank line, then write 3 to 5 bullets, each starting with "- ". Each bullet is one short sentence in everyday words, at most 20 words. Write nothing else: no introduction, no closing line, no subheadings. Even a huge bill gets at most 5 bullets, so pick what matters most to ordinary people.

Use only what the bill text and the details above it say. Never change or invent a number, date or name. Describe; never judge.`,

  P2: `Explain this bill to someone who has never heard of it, so simply that anyone could read it and get the gist. Build up from the basics so each bullet makes the next one easy.

Write a headline of at most 10 words on the first line, with no label or markdown. Leave a blank line, then write 3 to 5 bullets, each starting with "- ", in this order, skipping any the bill gives you nothing for:
- what the bill does, in one sentence
- who it affects
- the money and when it starts
- the one thing buried in the text a reader would most want to know
- where it stands now
Each bullet is one short sentence in everyday words, at most 20 words. Write nothing else: no introduction, no closing line, no subheadings. Even a huge bill gets at most 5 bullets, so pick what matters most to ordinary people.

Use only what the bill text and the details above it say. Never change or invent a number, date or name. Describe; never judge.`,
}
