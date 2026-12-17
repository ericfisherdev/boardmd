/**
 * Jira-style labels: free-form single words that tag issues across epics and sprints.
 * Like Jira, a label has no spaces; whitespace inside one becomes a hyphen.
 */

/** The label as stored: trimmed, inner whitespace joined by hyphens; null when blank. */
export function normalizeLabel(text: string): string | null {
	const label = text.trim().replace(/\s+/g, '-');
	return label === '' ? null : label;
}

/** Normalized labels in their original order, blanks and duplicates removed. */
export function normalizeLabels(texts: readonly string[]): string[] {
	const labels = texts.map(normalizeLabel).filter((label): label is string => label !== null);
	return [...new Set(labels)];
}

/** True when both lists hold the same labels, in any order. */
export function sameLabels(a: readonly string[], b: readonly string[]): boolean {
	const left = new Set(a);
	const right = new Set(b);
	return left.size === right.size && [...right].every((label) => left.has(label));
}

/** Every label used by any of the issues, sorted alphabetically without regard to case. */
export function labelsInUse(issues: readonly { readonly labels: readonly string[] }[]): string[] {
	const labels = new Set(issues.flatMap((issue) => issue.labels));
	return [...labels].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** True when no labels are selected, or the issue has at least one of them (Jira's "any of" label filter). */
export function hasAnySelectedLabel(issueLabels: readonly string[], selected: ReadonlySet<string>): boolean {
	return selected.size === 0 || issueLabels.some((label) => selected.has(label));
}
