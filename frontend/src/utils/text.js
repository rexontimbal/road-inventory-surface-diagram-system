// Title-cases a name as it's typed, e.g. "REX  timbal" -> "Rex  Timbal" --
// lowercases everything first so pasted/caps-lock input doesn't stay
// shouting, then capitalizes the first letter of each word (word boundary
// also fires after hyphens/apostrophes, so "mary-jane" -> "Mary-Jane" and
// "o'brien" -> "O'Brien").
export function toTitleCase(value) {
  return value.toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase())
}
