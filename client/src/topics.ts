/**
 * Topics for the idea focus (Briefs): picked ones kept as a list apart from the owner's own words,
 * as labels are in production apps (GitHub's topics, Linear's labels); they go to the writer as
 * fields any one of which will do (`focusBlock`). Lower case, as the owner would type them.
 */

/** The topic as it is saved and told to the writer: lower case. */
export function topicPhrase(label: string): string {
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** The label as shown: a capital first letter. */
export function topicLabel(phrase: string): string {
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

export function hasTopic(topics: readonly string[], label: string): boolean {
  const phrase = topicPhrase(label).toLowerCase();
  return topics.some((t) => t.toLowerCase() === phrase);
}

/** The list with the topic added at the end, or taken out; null when adding would pass `max`. */
export function toggleTopic(topics: readonly string[], label: string, max: number): string[] | null {
  const phrase = topicPhrase(label);
  if (hasTopic(topics, label)) return topics.filter((t) => t.toLowerCase() !== phrase.toLowerCase());
  return topics.length >= max ? null : [...topics, phrase];
}
