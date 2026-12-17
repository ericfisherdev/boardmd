import { Issue } from './issue';
import { hasAnySelectedLabel } from './label';

/** What the backlog and board filters narrow issues by. */
export interface IssueFilterCriteria {
	/** Free text; blank matches everything. */
	readonly text: string;
	/** Labels of which an issue needs any one; empty matches everything. */
	readonly labels: ReadonlySet<string>;
}

/** True when the issue matches the text and has any of the selected labels. */
export function matchesIssueFilter(issue: Issue, criteria: IssueFilterCriteria): boolean {
	return matchesText(issue, criteria.text) && hasAnySelectedLabel(issue.labels, criteria.labels);
}

/** Case-insensitive match on key, summary, assignee or a label; blank text matches everything. */
export function matchesText(issue: Issue, text: string): boolean {
	const needle = text.trim().toLowerCase();
	if (needle === '') return true;
	return [issue.key, issue.summary, issue.assignee ?? '', ...issue.labels].some((field) => field.toLowerCase().includes(needle));
}
