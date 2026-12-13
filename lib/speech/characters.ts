/**
 * Azure's billing rule, applied locally because the REST answer carries no count: every
 * Unicode character of the text, Han characters twice. The SSML has no other tags than
 * `<speak>` and `<voice>`, which are free.
 */
export function billableCharacters(input: { segments: { text: string }[] }): number {
  let count = 0;
  for (const { text } of input.segments) {
    for (const char of text) count += /\p{Script=Han}/u.test(char) ? 2 : 1;
  }
  return count;
}
