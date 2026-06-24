import {
	BookOpenIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	ShieldExclamationIcon,
	StarIcon as StarIconSolid,
} from "@heroicons/react/24/solid";
import { Chip, Label, ListBox, Spinner } from "@heroui/react";
import { useQueries, useQuery } from "@tanstack/react-query";
import Fuse from "fuse.js";
import { useMemo, useState } from "react";
import { useMultiSelect } from "../hooks/use-multi-select";
import { useTranslation } from "react-i18next";
import type { SkillResponse, VerdictDto } from "../generated/dto";
import { AgentIcons } from "./agent-icons";
import { useAgentAvailability } from "../hooks/use-agent-availability";
import { useApi } from "../hooks/use-api";
import { useFavorites } from "../hooks/use-favorites";
import { useTrustedSkills } from "../hooks/use-trusted-skills";
import { cn, filterItemsByAgentIds } from "../lib/utils";
import {
	globalSkillLockQueryOptions,
	projectSkillLockQueryOptions,
	skillAuditQueryOptions,
} from "../requests/skills";

interface SkillGroup {
	name: string;
	items: SkillResponse[];
	description: string;
}

interface SourceGroup {
	source: string;
	sourceType: string;
	skills: SkillGroup[];
}

interface SkillListProps {
	skills: SkillResponse[];
	selectedKeys: Set<string>;
	searchQuery: string;
	onSelectionChange: (keys: Set<string>, clickedKey?: string) => void;
	emptyMessage?: string;
	groupBySource?: boolean;
	projectPath?: string;
	selectionMode?: "none" | "single" | "multiple";
	isMultiSelectMode?: boolean;
	/** Audit every listed skill and flag the non-benign ones inline. */
	showAuditStatus?: boolean;
}

export function SkillList({
	skills,
	selectedKeys,
	searchQuery,
	onSelectionChange,
	emptyMessage,
	groupBySource = false,
	projectPath,
	selectionMode = "single",
	isMultiSelectMode = false,
	showAuditStatus = false,
}: SkillListProps) {
	const { t } = useTranslation();
	const api = useApi();
	const { availableAgents } = useAgentAvailability();
	const effectiveScope = groupBySource
		? projectPath
			? "project"
			: "global"
		: null;
	const enabledAgentIds = useMemo(
		() =>
			new Set(
				availableAgents
					.filter((agent) => !agent.isDisabled)
					.map((agent) => agent.id),
			),
		[availableAgents],
	);
	const visibleSkills = useMemo(
		() => filterItemsByAgentIds(skills, enabledAgentIds),
		[skills, enabledAgentIds],
	);

	const { data: globalLock, isLoading: isLoadingGlobalLock } = useQuery({
		...globalSkillLockQueryOptions({
			api,
			enabled: effectiveScope === "global",
		}),
	});

	const { data: projectLock, isLoading: isLoadingProjectLock } = useQuery({
		...projectSkillLockQueryOptions({
			api,
			projectPath,
			enabled: effectiveScope === "project" && Boolean(projectPath),
		}),
	});

	const isGroupingLoading =
		groupBySource &&
		((effectiveScope === "global" && isLoadingGlobalLock) ||
			(effectiveScope === "project" && isLoadingProjectLock));

	const groupedByName = useMemo(() => {
		const map = new Map<string, SkillResponse[]>();
		for (const skill of visibleSkills) {
			const existing = map.get(skill.name) ?? [];
			map.set(skill.name, [...existing, skill]);
		}
		return Array.from(map.entries()).map(([name, items]) => ({
			name,
			items,
			description: items.find((s) => s.description)?.description ?? "",
		}));
	}, [visibleSkills]);

	// Audit every listed skill (cached, shared key with the detail view) so the
	// list can flag risky skills at a glance. Only enabled where it's wanted.
	const auditTargets = useMemo(
		() =>
			showAuditStatus
				? groupedByName.map((group) => ({
						name: group.name,
						path:
							group.items.find((item) => item.source_path)
								?.source_path ?? undefined,
					}))
				: [],
		[showAuditStatus, groupedByName],
	);
	const auditResults = useQueries({
		queries: auditTargets.map((target) =>
			skillAuditQueryOptions({
				api,
				path: target.path,
				staleTime: 5 * 60_000,
			}),
		),
	});
	const verdictByName = new Map<string, VerdictDto>();
	auditTargets.forEach((target, index) => {
		const verdict = auditResults[index]?.data?.verdict;
		if (verdict && verdict !== "benign") {
			verdictByName.set(target.name, verdict);
		}
	});

	const fuse = useMemo(
		() =>
			new Fuse(groupedByName, {
				keys: [
					{ name: "name", weight: 2 },
					{ name: "description", weight: 1 },
				],
				threshold: 0.4,
				includeScore: true,
			}),
		[groupedByName],
	);

	const { isSkillStarred } = useFavorites();
	const { isSkillTrusted } = useTrustedSkills();

	const filteredByName = useMemo(() => {
		let items;
		if (!searchQuery) items = groupedByName;
		else items = fuse.search(searchQuery).map((result) => result.item);

		return [...items].sort((a, b) => {
			const aStarred = isSkillStarred(a.name);
			const bStarred = isSkillStarred(b.name);
			if (aStarred && !bStarred) return -1;
			if (!aStarred && bStarred) return 1;
			return 0;
		});
	}, [fuse, groupedByName, searchQuery, isSkillStarred]);

	const { sourceGroups, ungroupedGroups } = useMemo(() => {
		const findSkillSource = (
			skillName: string,
		): { source: string; sourceType: string } | null => {
			const relevantEntries =
				effectiveScope === "project"
					? projectLock?.skills
					: globalLock?.skills;
			const entry = relevantEntries?.find((s) => s.name === skillName);
			if (entry) {
				return {
					source: entry.source,
					sourceType: entry.sourceType,
				};
			}
			return null;
		};

		const byStarredThenName = (a: SkillGroup, b: SkillGroup) => {
			const aStarred = isSkillStarred(a.name);
			const bStarred = isSkillStarred(b.name);
			if (aStarred && !bStarred) return -1;
			if (!aStarred && bStarred) return 1;
			return a.name.localeCompare(b.name);
		};

		if (!groupBySource) {
			return {
				sourceGroups: [],
				ungroupedGroups: filteredByName,
			};
		}

		const groups = new Map<string, SourceGroup>();
		const singleItems: (SkillGroup & {
			source: string;
			sourceType: string;
		})[] = [];
		const unknown: SkillGroup[] = [];

		for (const group of filteredByName) {
			const sourceInfo = findSkillSource(group.name);
			if (sourceInfo) {
				const existing = groups.get(sourceInfo.source);
				if (existing) {
					existing.skills.push(group);
				} else {
					groups.set(sourceInfo.source, {
						source: sourceInfo.source,
						sourceType: sourceInfo.sourceType,
						skills: [group],
					});
				}
			} else {
				unknown.push(group);
			}
		}

		const multiItemGroups: SourceGroup[] = [];
		for (const sg of groups.values()) {
			if (sg.skills.length === 1) {
				singleItems.push({
					...sg.skills[0],
					source: sg.source,
					sourceType: sg.sourceType,
				});
			} else {
				multiItemGroups.push(sg);
			}
		}

		const sortedSourceGroups = multiItemGroups
			.map((sg) => ({
				...sg,
				skills: [...sg.skills].sort(byStarredThenName),
			}))
			.sort((a, b) => a.source.localeCompare(b.source));

		const ungroupedGroups = [...singleItems, ...unknown].sort(
			byStarredThenName,
		);

		return {
			sourceGroups: sortedSourceGroups,
			ungroupedGroups,
		};
	}, [
		filteredByName,
		groupBySource,
		globalLock,
		effectiveScope,
		projectLock,
		isSkillStarred,
	]);

	// A source's open state is the user's explicit choice when present, else the
	// default (auto-expand when there are few sources). Deriving the default from
	// the current sourceGroups each render avoids seeding it once from an empty
	// list before the query resolves, which left small groups collapsed.
	const [sourceOverrides, setSourceOverrides] = useState<
		Map<string, boolean>
	>(() => new Map());
	const defaultExpanded = sourceGroups.length <= 5;
	const isSourceExpanded = (source: string) =>
		sourceOverrides.get(source) ?? defaultExpanded;

	const toggleSource = (source: string) => {
		const open = isSourceExpanded(source);
		setSourceOverrides((prev) => {
			const next = new Map(prev);
			next.set(source, !open);
			return next;
		});
	};

	const { createSelectionHandler } = useMultiSelect({
		selectedKeys,
		onSelectionChange,
		isMultiSelectMode,
	});

	// Helper to render a skill item
	const renderSkillItem = (skillGroup: SkillGroup) => {
		const auditVerdict = isSkillTrusted(skillGroup.name)
			? undefined
			: verdictByName.get(skillGroup.name);
		return (
			<ListBox.Item
				key={skillGroup.name}
				id={skillGroup.name}
				textValue={skillGroup.name}
				className="data-selected:bg-surface"
			>
				<div className="flex w-full items-center gap-2">
					<div className="relative inline-flex size-4 shrink-0 items-center justify-center">
						{auditVerdict ? (
							<ShieldExclamationIcon
								aria-label={t(
									auditVerdict === "malicious"
										? "auditVerdictMalicious"
										: "auditVerdictSuspicious",
								)}
								className={cn(
									"size-4",
									auditVerdict === "malicious"
										? "text-danger"
										: "text-warning",
								)}
							/>
						) : (
							<BookOpenIcon className="size-4 text-muted" />
						)}
						{isSkillStarred(skillGroup.name) && (
							<StarIconSolid className="absolute -bottom-1 -left-1 size-2.5 text-warning" />
						)}
					</div>
					<Label className="flex-1 truncate">{skillGroup.name}</Label>
					<AgentIcons
						items={skillGroup.items}
						overflowVariant="square"
					/>
				</div>
			</ListBox.Item>
		);
	};

	if (groupBySource) {
		if (isGroupingLoading) {
			return (
				<div className="flex flex-1 items-center justify-center overflow-y-auto">
					<Spinner size="lg" />
				</div>
			);
		}

		const hasItems = sourceGroups.length > 0 || ungroupedGroups.length > 0;
		if (!hasItems) {
			return (
				<p className="px-3 py-6 text-center text-sm text-muted">
					{emptyMessage ?? t("noSkillsMatch")}
				</p>
			);
		}

		return (
			<div className="flex-1 overflow-y-auto">
				{sourceGroups.map((sg) => (
					<div key={sg.source} className="border-y border-separator">
						<button
							type="button"
							onClick={() => toggleSource(sg.source)}
							className="
         flex w-full items-center gap-2 px-3 py-2 text-left transition-colors
         hover:bg-surface-secondary
       "
						>
							{isSourceExpanded(sg.source) ? (
								<ChevronDownIcon className="size-4 shrink-0 text-muted" />
							) : (
								<ChevronRightIcon className="size-4 shrink-0 text-muted" />
							)}
							<div className="min-w-0 flex-1">
								<p className="truncate text-sm font-medium text-foreground">
									{sg.source}
								</p>
							</div>
							<Chip size="sm" variant="secondary">
								{sg.skills.length}
							</Chip>
						</button>

						{isSourceExpanded(sg.source) && (
							<ListBox
								aria-label={`Skills from ${sg.source}`}
								selectionMode={selectionMode}
								selectionBehavior="toggle"
								selectedKeys={selectedKeys}
								onSelectionChange={createSelectionHandler(
									sg.skills.map((s) => s.name),
								)}
								className="p-2 pl-6"
							>
								{sg.skills.map(renderSkillItem)}
							</ListBox>
						)}
					</div>
				))}

				{ungroupedGroups.length > 0 && (
					<ListBox
						aria-label="Ungrouped skills"
						selectionMode={selectionMode}
						selectionBehavior="toggle"
						selectedKeys={selectedKeys}
						onSelectionChange={createSelectionHandler(
							ungroupedGroups.map((s) => s.name),
						)}
						className="p-2"
					>
						{ungroupedGroups.map(renderSkillItem)}
					</ListBox>
				)}
			</div>
		);
	}

	if (filteredByName.length === 0) {
		return (
			<p className="px-3 py-6 text-center text-sm text-muted">
				{emptyMessage ?? t("noSkillsMatch")}
			</p>
		);
	}

	return (
		<div className="flex-1 overflow-y-auto">
			<ListBox
				aria-label="Skills"
				selectionMode={selectionMode}
				selectionBehavior="toggle"
				selectedKeys={selectedKeys}
				onSelectionChange={createSelectionHandler(
					filteredByName.map((s) => s.name),
				)}
				className="p-2"
			>
				{filteredByName.map(renderSkillItem)}
			</ListBox>
		</div>
	);
}
