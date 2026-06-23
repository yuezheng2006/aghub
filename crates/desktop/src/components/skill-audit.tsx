import {
	ChevronDownIcon,
	ChevronUpIcon,
	ShieldCheckIcon,
} from "@heroicons/react/24/solid";
import { Card, Chip } from "@heroui/react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
	AuditReportDto,
	CategoryDto,
	SeverityDto,
	VerdictDto,
} from "../generated/dto";
import { cn } from "../lib/utils";

type ChipColor = "success" | "warning" | "danger" | "default";

const VERDICT_COLOR: Record<VerdictDto, ChipColor> = {
	benign: "success",
	suspicious: "warning",
	malicious: "danger",
};

const VERDICT_LABEL_KEY: Record<VerdictDto, string> = {
	benign: "auditVerdictBenign",
	suspicious: "auditVerdictSuspicious",
	malicious: "auditVerdictMalicious",
};

const VERDICT_SUMMARY_KEY: Record<VerdictDto, string> = {
	benign: "auditSummaryBenign",
	suspicious: "auditSummarySuspicious",
	malicious: "auditSummaryMalicious",
};

const VERDICT_ICON_CLASS: Record<VerdictDto, string> = {
	benign: "text-success",
	suspicious: "text-warning",
	malicious: "text-danger",
};

const VERDICT_BADGE_HOVER_BG: Record<VerdictDto, string> = {
	benign: "hover:bg-success/10",
	suspicious: "hover:bg-warning/10",
	malicious: "hover:bg-danger/10",
};

const SEVERITY_COLOR: Record<SeverityDto, ChipColor> = {
	info: "default",
	low: "default",
	medium: "warning",
	high: "danger",
	critical: "danger",
};

const SEVERITY_LABEL_KEY: Record<SeverityDto, string> = {
	info: "auditSeverityInfo",
	low: "auditSeverityLow",
	medium: "auditSeverityMedium",
	high: "auditSeverityHigh",
	critical: "auditSeverityCritical",
};

const CATEGORY_LABEL_KEY: Record<CategoryDto, string> = {
	credential_exfil: "auditCategoryCredentialExfil",
	data_exfil: "auditCategoryDataExfil",
	command_injection: "auditCategoryCommandInjection",
	prompt_injection: "auditCategoryPromptInjection",
	tool_chaining: "auditCategoryToolChaining",
	persistence: "auditCategoryPersistence",
	host_tamper: "auditCategoryHostTamper",
	obfuscation: "auditCategoryObfuscation",
	other: "auditCategoryOther",
};

interface SkillAuditProps {
	report: AuditReportDto;
	className?: string;
}

/**
 * Security-audit result for a skill. The verdict badge + a plain-language
 * one-line summary are always visible; the per-finding detail collapses,
 * defaulting open for Suspicious/Malicious so a real risk is never hidden,
 * and closed for Benign.
 *
 * Each finding leads with a human-readable risk description (i18n, falling back
 * to the backend's English `evidence`); the rule category and file location are
 * secondary. The internal rule id is intentionally not shown.
 */
export function SkillAudit({ report, className }: SkillAuditProps) {
	const { t } = useTranslation();
	const findingCount = report.findings.length;
	const hasFindings = findingCount > 0;
	const [expanded, setExpanded] = useState(report.verdict !== "benign");

	return (
		<Card variant="secondary" className={className}>
			<Card.Content className="space-y-3">
				<button
					type="button"
					className={cn(
						"flex w-full items-center gap-2 text-left",
						hasFindings ? "cursor-pointer" : "cursor-default",
					)}
					onClick={() => hasFindings && setExpanded((v) => !v)}
					aria-expanded={hasFindings ? expanded : undefined}
				>
					<ShieldCheckIcon
						className="size-4 shrink-0 text-muted"
						aria-hidden
					/>
					<Chip
						color={VERDICT_COLOR[report.verdict]}
						variant="soft"
						size="sm"
					>
						{t(VERDICT_LABEL_KEY[report.verdict])}
					</Chip>
					<span className="min-w-0 flex-1 truncate text-sm text-muted">
						{t(VERDICT_SUMMARY_KEY[report.verdict])}
					</span>
					{hasFindings && (
						<span className="shrink-0 text-xs tabular-nums text-muted">
							{t("auditFindingCount", { count: findingCount })}
						</span>
					)}
					{hasFindings &&
						(expanded ? (
							<ChevronUpIcon
								className="size-4 shrink-0 text-muted"
								aria-hidden
							/>
						) : (
							<ChevronDownIcon
								className="size-4 shrink-0 text-muted"
								aria-hidden
							/>
						))}
				</button>

				{expanded && hasFindings && (
					<ul className="space-y-2.5 border-t border-separator pt-3">
						{report.findings.map((f) => (
							<li
								key={`${f.rule_id}:${f.file}:${f.line ?? 0}`}
								className="flex items-start gap-2.5"
							>
								<Chip
									color={SEVERITY_COLOR[f.severity]}
									variant="soft"
									size="sm"
									className="mt-0.5 shrink-0"
								>
									{t(SEVERITY_LABEL_KEY[f.severity])}
								</Chip>
								<div className="min-w-0 flex-1 space-y-0.5">
									<p className="text-sm text-foreground">
										{t(`auditEvidence_${f.rule_id}`, {
											defaultValue: f.evidence,
										})}
									</p>
									<p className="text-[11px] text-muted">
										{t(CATEGORY_LABEL_KEY[f.category])}
										{" · "}
										<span className="font-mono">
											{f.file}
											{f.line != null ? `:${f.line}` : ""}
										</span>
									</p>
								</div>
							</li>
						))}
					</ul>
				)}
			</Card.Content>
		</Card>
	);
}

interface SkillAuditBadgeProps {
	report: AuditReportDto;
}

/**
 * Compact audit indicator: a single coloured shield that expands on hover into
 * a tinted pill revealing the verdict label (the grid column animates from 0 to
 * its content width). Used where a clean verdict shouldn't cost a whole card
 * (e.g. the skill-detail header). Pair with the full {@link SkillAudit} card for
 * non-benign skills.
 */
export function SkillAuditBadge({ report }: SkillAuditBadgeProps) {
	const { t } = useTranslation();
	const verdict = report.verdict;
	return (
		<div
			role="img"
			aria-label={`${t(VERDICT_LABEL_KEY[verdict])} · ${t(
				VERDICT_SUMMARY_KEY[verdict],
			)}`}
			className={cn(
				"group inline-flex shrink-0 items-center rounded-full p-1 transition-colors",
				VERDICT_BADGE_HOVER_BG[verdict],
				VERDICT_ICON_CLASS[verdict],
			)}
		>
			<ShieldCheckIcon className="size-4 shrink-0" aria-hidden />
			<span
				className={cn(
					"grid grid-cols-[0fr] transition-[grid-template-columns]",
					"duration-200 ease-out group-hover:grid-cols-[1fr]",
				)}
			>
				<span className="overflow-hidden whitespace-nowrap text-xs font-medium opacity-0 transition-opacity duration-200 group-hover:pl-1 group-hover:opacity-100">
					{t(VERDICT_LABEL_KEY[verdict])}
				</span>
			</span>
		</div>
	);
}
