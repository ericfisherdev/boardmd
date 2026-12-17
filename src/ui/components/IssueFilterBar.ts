import { Menu, setIcon, setTooltip } from 'obsidian';
import { Issue } from '../../domain/issue';
import { matchesIssueFilter } from '../../domain/issueFilter';

/**
 * Toolbar controls that narrow the issues a view shows: a text search and a label filter.
 * An issue is shown when it matches the text and has any of the selected labels.
 */
export class IssueFilterBar {
	private query = '';
	private readonly selected = new Set<string>();
	private available: readonly string[] = [];
	private readonly labelButton: HTMLButtonElement;
	private readonly labelText: HTMLElement;

	/** @param onChange called after the user changes the filter, so the view can re-render. */
	constructor(
		parent: HTMLElement,
		private readonly onChange: () => void,
	) {
		const search = parent.createEl('input', {
			type: 'search',
			cls: 'boardmd-filter',
			attr: { placeholder: 'Filter issues', 'aria-label': 'Filter issues' },
		});
		search.addEventListener('input', () => {
			this.query = search.value;
			this.onChange();
		});
		this.labelButton = parent.createEl('button', { cls: 'boardmd-label-filter', attr: { 'aria-haspopup': 'menu' } });
		setIcon(this.labelButton.createSpan({ cls: 'boardmd-button-icon' }), 'tag');
		this.labelText = this.labelButton.createSpan();
		this.labelButton.addEventListener('click', () => this.showLabelMenu());
		this.renderLabelButton();
	}

	/** Offers the labels now in use; selected labels that no issue has any more are dropped. Call before filtering. */
	sync(available: readonly string[]): void {
		this.available = available;
		for (const label of [...this.selected]) if (!available.includes(label)) this.selected.delete(label);
		this.renderLabelButton();
	}

	matches(issue: Issue): boolean {
		return matchesIssueFilter(issue, { text: this.query, labels: this.selected });
	}

	/** True when the filter hides anything: there is search text or a selected label. */
	get isActive(): boolean {
		return this.query.trim() !== '' || this.selected.size > 0;
	}

	private showLabelMenu(): void {
		const menu = new Menu();
		for (const label of this.available) {
			menu.addItem((item) => item.setTitle(label).setChecked(this.selected.has(label)).onClick(() => this.toggle(label)));
		}
		if (this.selected.size > 0) {
			menu.addSeparator();
			menu.addItem((item) => item.setTitle('Clear label filter').setIcon('x').onClick(() => this.clear()));
		}
		const box = this.labelButton.getBoundingClientRect();
		menu.showAtPosition({ x: box.left, y: box.bottom });
	}

	private toggle(label: string): void {
		if (!this.selected.delete(label)) this.selected.add(label);
		this.changed();
	}

	private clear(): void {
		this.selected.clear();
		this.changed();
	}

	private changed(): void {
		this.renderLabelButton();
		this.onChange();
	}

	private renderLabelButton(): void {
		const chosen = this.available.filter((label) => this.selected.has(label));
		this.labelText.setText(labelButtonText(chosen));
		this.labelButton.toggleClass('is-active', chosen.length > 0);
		this.labelButton.disabled = this.available.length === 0;
		setTooltip(this.labelButton, this.tooltip(chosen));
	}

	private tooltip(chosen: readonly string[]): string {
		if (this.available.length === 0) return 'No issues have labels yet';
		return chosen.length === 0 ? 'Show only issues with these labels' : `Showing issues labelled ${chosen.join(' or ')}`;
	}
}

function labelButtonText(chosen: readonly string[]): string {
	if (chosen.length === 0) return 'Labels';
	return chosen.length === 1 ? (chosen[0] ?? '') : `${chosen.length} labels`;
}
