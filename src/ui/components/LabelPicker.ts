import { AbstractInputSuggest, App, setIcon } from 'obsidian';
import { normalizeLabel } from '../../domain/label';

export interface LabelPickerOptions {
	/** Labels already used on the board, offered as suggestions. */
	readonly known: readonly string[];
	/** Labels selected when the picker opens. */
	readonly initial: readonly string[];
	readonly onChange: (labels: string[]) => void;
}

/** A suggestion: an existing label, or the typed text as a new one. */
interface LabelSuggestion {
	readonly label: string;
	readonly isNew: boolean;
}

const MAX_SUGGESTIONS = 30;
const PLACEHOLDER = 'Add a label';

/** Chips for the chosen labels plus a type-ahead box that suggests existing labels or creates a new one. */
export class LabelPicker {
	private selected: string[];
	private readonly chipsEl: HTMLElement;
	private readonly input: HTMLInputElement;

	constructor(
		app: App,
		container: HTMLElement,
		private readonly options: LabelPickerOptions,
	) {
		this.selected = [...options.initial];
		const root = container.createDiv({ cls: 'boardmd-picker' });
		this.chipsEl = root.createDiv({ cls: 'boardmd-label-chips' });
		this.input = root.createEl('input', { type: 'text', attr: { placeholder: PLACEHOLDER, 'aria-label': PLACEHOLDER } });
		new LabelSuggest(app, this.input, (query) => this.suggestionsFor(query)).onSelect(({ label }) => {
			this.add(label);
			this.input.value = '';
		});
		this.renderChips();
	}

	/** Adds text still typed in the box as a label, so it is not lost when the form is submitted or closed. */
	commitPending(): void {
		const label = normalizeLabel(this.input.value);
		this.input.value = '';
		if (label !== null) this.add(label);
	}

	/** Matching unselected labels; the typed text comes first when it is not a label yet. */
	private suggestionsFor(query: string): LabelSuggestion[] {
		const typed = normalizeLabel(query);
		const needle = typed?.toLowerCase() ?? '';
		const matches = this.options.known
			.filter((label) => !this.selected.includes(label) && label.toLowerCase().includes(needle))
			.map((label) => ({ label, isNew: false }));
		const isNew = typed !== null && !this.selected.includes(typed) && !this.options.known.includes(typed);
		return isNew ? [{ label: typed, isNew: true }, ...matches] : matches;
	}

	private add(label: string): void {
		if (this.selected.includes(label)) return;
		this.selected = [...this.selected, label];
		this.changed();
	}

	private remove(label: string): void {
		this.selected = this.selected.filter((selectedLabel) => selectedLabel !== label);
		this.changed();
	}

	private changed(): void {
		this.renderChips();
		this.options.onChange([...this.selected]);
	}

	private renderChips(): void {
		this.chipsEl.empty();
		for (const label of this.selected) {
			const chip = this.chipsEl.createDiv({ cls: 'boardmd-label boardmd-label-chip' });
			chip.createSpan({ text: label });
			const remove = chip.createEl('button', {
				cls: 'clickable-icon boardmd-chip-remove',
				attr: { type: 'button', 'aria-label': `Remove label ${label}` },
			});
			setIcon(remove, 'x');
			remove.addEventListener('click', () => this.remove(label));
		}
	}
}

class LabelSuggest extends AbstractInputSuggest<LabelSuggestion> {
	constructor(
		app: App,
		inputEl: HTMLInputElement,
		private readonly suggestionsFor: (query: string) => LabelSuggestion[],
	) {
		super(app, inputEl);
		this.limit = MAX_SUGGESTIONS;
	}

	protected getSuggestions(query: string): LabelSuggestion[] {
		return this.suggestionsFor(query);
	}

	renderSuggestion({ label, isNew }: LabelSuggestion, el: HTMLElement): void {
		if (isNew) el.createSpan({ cls: 'boardmd-muted', text: 'New label: ' });
		el.createSpan({ cls: 'boardmd-label', text: label });
	}

	selectSuggestion(suggestion: LabelSuggestion, evt: MouseEvent | KeyboardEvent): void {
		super.selectSuggestion(suggestion, evt);
		this.close();
	}
}
