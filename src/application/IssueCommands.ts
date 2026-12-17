import { buildBoard, issuesInContainer } from '../domain/boardModels';
import { IssueNotInActiveSprintError, InvalidIssueSummaryError, NoActiveSprintError, NoRemovedStatusError } from '../domain/errors';
import { assertValidStoryPoints, emptyIssueLinks, Issue, IssueChanges, IssuePriority, IssueType } from '../domain/issue';
import { normalizeLabels, sameLabels } from '../domain/label';
import { nextFreeKeys } from '../domain/issueKey';
import { planPlacement, rankAfterLast, RankAssignment } from '../domain/ranking';
import { SprintState } from '../domain/sprint';
import { assertPlannable, requireIssue } from './lookups';
import { BoardConfig, Clock, IssueRepository, SprintReader } from './ports';

export interface IssueDraft {
	readonly summary: string;
	readonly type: IssueType;
	readonly priority: IssuePriority;
	readonly points: number | null;
	readonly assignee: string | null;
	/** Sprint to plan the issue into; null for the backlog. */
	readonly sprint: string | null;
	/** Key of the parent issue, if any. */
	readonly parent: string | null;
	readonly labels: readonly string[];
	readonly description: string;
}

/** Fields a user edits directly; placement, status and links have dedicated commands. */
export type IssueDetails = Pick<Issue, 'summary' | 'type' | 'priority' | 'points' | 'assignee' | 'labels'>;

export class IssueCommands {
	constructor(
		private readonly issues: IssueRepository,
		private readonly sprints: SprintReader,
		private readonly config: BoardConfig,
		private readonly clock: Clock,
	) {}

	/** @throws InvalidIssueSummaryError, InvalidStoryPointsError, IssueNotFoundError, SprintNotFoundError, SprintClosedError */
	async create(draft: IssueDraft): Promise<Issue> {
		const summary = requireSummary(draft.summary);
		assertValidStoryPoints(draft.points);
		assertPlannable(this.sprints, draft.sprint);
		if (draft.parent !== null) requireIssue(this.issues, draft.parent);
		const issue: Issue = {
			key: this.nextFreeKey(),
			summary,
			type: draft.type,
			status: this.config.workflow.initialStatus.id,
			priority: draft.priority,
			points: draft.points,
			sprint: draft.sprint,
			rank: rankAfterLast(this.containerIssues(draft.sprint)),
			assignee: draft.assignee,
			parent: draft.parent,
			links: emptyIssueLinks(),
			created: this.clock.today(),
			resolved: null,
			source: null,
			labels: normalizeLabels(draft.labels),
		};
		await this.issues.create(issue, draft.description);
		return issue;
	}

	/** @throws IssueNotFoundError, InvalidIssueSummaryError, InvalidStoryPointsError */
	async editDetails(key: string, details: IssueDetails): Promise<void> {
		const changes = this.detailChanges(requireIssue(this.issues, key), details);
		if (hasChanges(changes)) await this.issues.update(key, changes);
	}

	/**
	 * The validated edit as the fields that actually differ from the stored issue (empty when none do).
	 * @throws InvalidIssueSummaryError, InvalidStoryPointsError
	 */
	detailChanges(issue: Issue, details: IssueDetails): IssueChanges {
		assertValidStoryPoints(details.points);
		const edited: IssueDetails = { ...details, summary: requireSummary(details.summary), labels: normalizeLabels(details.labels) };
		const differing = (Object.keys(edited) as (keyof IssueDetails)[]).filter((field) => !sameDetail(field, edited, issue));
		return Object.fromEntries(differing.map((field) => [field, edited[field]]));
	}

	/**
	 * The fields a move to `statusId` changes (empty when the issue already has that status).
	 * @throws UnknownStatusError
	 */
	statusChange(issue: Issue, statusId: string): IssueChanges {
		const changes = this.statusChanges(issue, statusId);
		return issue.status === statusId ? {} : changes;
	}

	/** @throws IssueNotFoundError, UnknownStatusError */
	async transition(key: string, statusId: string): Promise<void> {
		const issue = requireIssue(this.issues, key);
		await this.issues.update(key, this.statusChanges(issue, statusId));
	}

	/**
	 * Plans the issue into a sprint (or the backlog when null), directly before `beforeKey` or last.
	 * @throws IssueNotFoundError, SprintNotFoundError, SprintClosedError
	 */
	async move(key: string, sprintName: string | null, beforeKey: string | null): Promise<void> {
		requireIssue(this.issues, key);
		assertPlannable(this.sprints, sprintName);
		const placement = planPlacement(this.containerIssues(sprintName), key, beforeKey);
		await this.applyPlacement(key, placement, { sprint: sprintName });
	}

	/**
	 * Moves an active-sprint issue to a board column, directly before `beforeKey` or last.
	 * @throws IssueNotFoundError, UnknownStatusError, NoActiveSprintError, IssueNotInActiveSprintError
	 */
	async placeOnBoard(key: string, statusId: string, beforeKey: string | null): Promise<void> {
		const issue = requireIssue(this.issues, key);
		const statusChanges = this.statusChanges(issue, statusId);
		const board = buildBoard(this.issues.findAll(), this.sprints.findAll(), this.config.workflow);
		if (!board) throw new NoActiveSprintError();
		if (issue.sprint !== board.sprint.name) throw new IssueNotInActiveSprintError(key);
		const column = board.columns.find((c) => c.status.id === statusId)?.issues ?? [];
		await this.applyPlacement(key, planPlacement(column, key, beforeKey), statusChanges);
	}

	/**
	 * Takes the issue off the backlog: moves it to the Removed status and out of the active or a planned
	 * sprint. The note stays, so links to it keep working.
	 * @returns the fields as they were, for {@link undo}.
	 * @throws IssueNotFoundError, NoRemovedStatusError
	 */
	async remove(key: string): Promise<IssueChanges> {
		const issue = requireIssue(this.issues, key);
		const removed = this.config.workflow.removedStatus;
		if (!removed) throw new NoRemovedStatusError();
		const sprint = issue.sprint === null ? null : this.sprints.findByName(issue.sprint);
		const leavesSprint = sprint !== null && sprint.state !== SprintState.Closed;
		const changes: IssueChanges = { ...this.statusChanges(issue, removed.id), ...(leavesSprint ? { sprint: null } : {}) };
		const previous = Object.fromEntries(
			(Object.keys(changes) as (keyof IssueChanges)[]).map((field) => [field, issue[field as keyof Issue]]),
		) as IssueChanges;
		await this.issues.update(key, changes);
		return previous;
	}

	/**
	 * Puts a removed or done issue back in the backlog, in the workflow's initial status.
	 * @throws IssueNotFoundError
	 */
	async restore(key: string): Promise<void> {
		await this.transition(key, this.config.workflow.initialStatus.id);
	}

	/**
	 * Writes back the fields {@link remove} returned.
	 * @throws IssueNotFoundError
	 */
	async undo(key: string, previous: IssueChanges): Promise<void> {
		requireIssue(this.issues, key);
		if (hasChanges(previous)) await this.issues.update(key, previous);
	}

	private statusChanges(issue: Issue, statusId: string): IssueChanges {
		const { workflow } = this.config;
		const status = workflow.require(statusId);
		const becomesDone = workflow.isDone(status.id);
		if (becomesDone && workflow.isDone(issue.status) && issue.resolved !== null) return { status: status.id };
		return { status: status.id, resolved: becomesDone ? this.clock.today() : null };
	}

	private async applyPlacement(key: string, placement: RankAssignment[], changes: IssueChanges): Promise<void> {
		const ownRank = placement.find((assignment) => assignment.key === key)?.rank;
		await this.issues.update(key, { ...changes, ...(ownRank === undefined ? {} : { rank: ownRank }) });
		for (const assignment of placement) {
			if (assignment.key !== key) await this.issues.update(assignment.key, { rank: assignment.rank });
		}
	}

	private containerIssues(sprintName: string | null): Issue[] {
		return issuesInContainer(this.issues.findAll(), this.sprints.findAll(), this.config.workflow, sprintName);
	}

	private nextFreeKey(): string {
		const keys = this.issues.findAll().map((issue) => issue.key);
		const [key] = nextFreeKeys(this.config.keyPrefix, keys, (candidate) => this.issues.exists(candidate), 1);
		if (key === undefined) throw new Error('No free issue key was found.');
		return key;
	}
}

export function hasChanges(changes: IssueChanges): boolean {
	return Object.keys(changes).length > 0;
}

function sameDetail(field: keyof IssueDetails, edited: IssueDetails, stored: IssueDetails): boolean {
	return field === 'labels' ? sameLabels(edited.labels, stored.labels) : edited[field] === stored[field];
}

/** @throws InvalidIssueSummaryError */
function requireSummary(summary: string): string {
	const trimmed = summary.trim();
	if (trimmed === '') throw new InvalidIssueSummaryError();
	return trimmed;
}
