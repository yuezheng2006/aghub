import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
	InstallSkillRequest,
	AuditReportDto,
	MarketSkill,
} from "../../../generated/dto";
import { useAgentAvailability } from "../../../hooks/use-agent-availability";
import { useApi } from "../../../hooks/use-api";
import { useInstallTarget } from "../../../hooks/use-install-target";
import { supportsSkillMutation } from "../../../lib/agent-capabilities";
import {
	buildPendingResults,
	type InstallResult,
} from "../../../lib/install-utils";
import { installSkillMutationOptions } from "../../../requests/skills";
import { capture, captureException } from "../../../lib/analytics";

/**
 * Install runs in two phases so the audit is a visible step before anything is
 * written: `auditing` (clone + audit) → either install straight away (Benign)
 * or `review` (Suspicious asks to confirm, Malicious asks to force) → `installing`.
 */
export type InstallPhase =
	| "picker"
	| "auditing"
	| "review"
	| "installing"
	| "done";

export function useSkillInstall() {
	const { t } = useTranslation();
	const api = useApi();
	const queryClient = useQueryClient();
	const { availableAgents } = useAgentAvailability();
	const {
		projects,
		installToProject,
		setInstallToProject,
		selectedProjectId,
		selectedProject,
		canInstallToProject,
		setSelectedProjectId,
		resetInstallTarget,
	} = useInstallTarget();
	const installMutation = useMutation(
		installSkillMutationOptions({
			api,
			queryClient,
		}),
	);

	const [installModalOpen, setInstallModalOpen] = useState(false);
	const [selectedSkill, setSelectedSkill] = useState<MarketSkill | null>(
		null,
	);
	const [selectedAgents, setSelectedAgents] = useState<Set<string>>(
		() => new Set(),
	);
	const [installResults, setInstallResults] = useState<InstallResult[]>([]);
	const [installAll, setInstallAll] = useState(false);
	const [phase, setPhase] = useState<InstallPhase>("picker");
	const [audit, setAudit] = useState<AuditReportDto | null>(null);
	const [pendingSessionId, setPendingSessionId] = useState<string | null>(
		null,
	);

	const skillAgents = availableAgents.filter(
		(a) =>
			a.isUsable &&
			supportsSkillMutation(a, installToProject ? "project" : "global"),
	);

	const resetState = () => {
		setSelectedAgents(new Set());
		setInstallResults([]);
		setInstallAll(false);
		setPhase("picker");
		setAudit(null);
		setPendingSessionId(null);
	};

	const handleInstallClick = (skill: MarketSkill) => {
		setSelectedSkill(skill);
		resetState();
		resetInstallTarget();
		setInstallModalOpen(true);
	};

	const buildRequest = (
		skill: MarketSkill,
		overrides: Partial<InstallSkillRequest>,
	): InstallSkillRequest => ({
		source: skill.source,
		agents: Array.from(selectedAgents),
		skills: installAll ? [] : [skill.name],
		scope: installToProject ? "project" : "global",
		project_path: selectedProject?.path ?? null,
		install_all: installAll,
		force_unsafe: false,
		session_id: null,
		audit_only: false,
		...overrides,
	});

	const errorResults = (err: unknown) =>
		buildPendingResults(selectedAgents, availableAgents).map((result) => ({
			...result,
			status: "error" as const,
			error: err instanceof Error ? err.message : String(err),
		}));

	// Phase 2 — actually install, reusing the clone the audit already made.
	// Benign reaches here automatically; Suspicious/Malicious only on confirm.
	const runInstall = async (
		skill: MarketSkill,
		sessionId: string | null,
		force: boolean,
	) => {
		const pendingResults = buildPendingResults(
			selectedAgents,
			availableAgents,
		);
		setInstallResults(pendingResults);
		setPhase("installing");
		try {
			const response = await installMutation.mutateAsync(
				buildRequest(skill, {
					force_unsafe: force,
					session_id: sessionId,
					audit_only: false,
				}),
			);
			setAudit(response.audit ?? null);
			// If the re-audit blocks (only possible on the benign auto-path),
			// fall back to review so the user can still force, like the other
			// install surfaces — never a dead-end "install failed".
			if (response.audit_blocked) {
				setPhase("review");
				return;
			}
			if (response.success) {
				capture("skill installed", {
					skill_source: skill.source,
					agents: Array.from(selectedAgents),
					scope: installToProject ? "project" : "global",
					install_all: installAll,
				});
			}
			setInstallResults(
				pendingResults.map((result) => ({
					...result,
					status: (response.success ? "success" : "error") as
						| "success"
						| "error",
					error: response.success
						? undefined
						: t("skillInstallFailed"),
				})),
			);
		} catch (err) {
			captureException(err);
			setInstallResults(errorResults(err));
		}
		setPhase("done");
	};

	// Phase 1 — audit only. Clone + audit, show the verdict, then act per policy.
	const handleInstall = async () => {
		if (!selectedSkill || selectedAgents.size === 0) return;
		if (installToProject && !selectedProjectId) return;

		const skill = selectedSkill;
		setPhase("auditing");
		try {
			const response = await api.skills.install(
				buildRequest(skill, { audit_only: true }),
			);
			setAudit(response.audit ?? null);
			setPendingSessionId(response.session_id ?? null);

			const verdict = response.audit?.verdict;
			if (!verdict || verdict === "benign") {
				await runInstall(skill, response.session_id ?? null, false);
			} else {
				setPhase("review");
			}
		} catch (err) {
			captureException(err);
			setInstallResults(errorResults(err));
			setPhase("done");
		}
	};

	// Any non-benign verdict reaching review is an override, so force install.
	const handleConfirmInstall = () => {
		if (!selectedSkill) return;
		runInstall(selectedSkill, pendingSessionId, true);
	};

	const handleCloseInstallModal = () => {
		setInstallModalOpen(false);
		setSelectedSkill(null);
		resetState();
		resetInstallTarget();
	};

	return {
		installModalOpen,
		selectedSkill,
		selectedAgents,
		setSelectedAgents,
		installResults,
		phase,
		skillAgents,
		installAll,
		setInstallAll,
		installToProject,
		setInstallToProject,
		canInstallToProject,
		selectedProjectId,
		setSelectedProjectId,
		projects,
		audit,
		handleInstallClick,
		handleInstall,
		handleConfirmInstall,
		handleCloseInstallModal,
	};
}
