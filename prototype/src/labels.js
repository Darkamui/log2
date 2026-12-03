// Names the modern view shows. The game draws place names as pictures (read off by eye, observed) and names most
// speakers inside their first line; this table covers the lines that carry no name (proposed).
export const PLACES = { 203: 'East District 439', 207: "Goku's Home" };
const SPEAKERS = { 1: 'Gohan', 2: 'Gohan', 3: 'Piccolo', 43: 'Chi-Chi', 63: 'Goku', 66: 'Goku', 73: 'Krillin' };

// "NAME: words" -> the name goes to the tag, the words stay as they are.
export function splitSpeaker(text, who) {
  const m = /^([A-Z][A-Z .'-]*): */.exec(text);
  if (!m) return { name: SPEAKERS[who] ?? null, body: text };
  const name = m[1].toLowerCase().replace(/(^|[ .-])([a-z])/g, (s, a, b) => a + b.toUpperCase());
  return { name, body: text.slice(m[0].length) };
}
