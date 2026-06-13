import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuditReportDto, MarketSkill } from "../../../generated/dto";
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
	const [isInstalling, setIsInstalling] = useState(false);
	const [installAll, setInstallAll] = useState(false);
	const [audit, setAudit] = useState<AuditReportDto | null>(null);
	const [auditBlocked, setAuditBlocked] = useState(false);
	const [pendingSessionId, setPendingSessionId] = useState<string | null>(
		null,
	);

	const skillAgents = availableAgents.filter(
		(a) =>
			a.isUsable &&
			supportsSkillMutation(a, installToProject ? "project" : "global"),
	);

	const handleInstallClick = (skill: MarketSkill) => {
		setSelectedSkill(skill);
		setSelectedAgents(new Set());
		setInstallResults([]);
		setInstallAll(false);
		setAudit(null);
		setAuditBlocked(false);
		setPendingSessionId(null);
		resetInstallTarget();
		setInstallModalOpen(true);
	};

	// One install pass: clone → audit → install. The audit report always comes
	// back and is shown in the flow; a Suspicious/Malicious verdict blocks the
	// install (with a session_id), and the "install anyway" retry calls this
	// again with force + that session_id so the already-cloned source is
	// reused instead of re-cloned.
	const runInstall = async (
		forceUnsafe: boolean,
		sessionId: string | null,
	) => {
		if (!selectedSkill) return;
		if (selectedAgents.size === 0) return;
		if (installToProject && !selectedProjectId) return;

		setIsInstalling(true);
		setAuditBlocked(false);

		const pendingResults = buildPendingResults(
			selectedAgents,
			availableAgents,
		);
		setInstallResults(pendingResults);

		try {
			const response = await installMutation.mutateAsync({
				source: selectedSkill.source,
				agents: Array.from(selectedAgents),
				skills: installAll ? [] : [selectedSkill.name],
				scope: installToProject ? "project" : "global",
				project_path: selectedProject?.path ?? null,
				install_all: installAll,
				force_unsafe: forceUnsafe,
				session_id: sessionId,
			});

			setAudit(response.audit ?? null);

			if (response.audit_blocked) {
				setAuditBlocked(true);
				setPendingSessionId(response.session_id ?? null);
				setInstallResults([]);
				setIsInstalling(false);
				return;
			}

			const updatedResults = pendingResults.map((result) => ({
				...result,
				status: (response.success ? "success" : "error") as
					| "success"
					| "error",
				error: response.success ? undefined : t("skillInstallFailed"),
			}));

			if (response.success) {
				capture("skill installed", {
					skill_source: selectedSkill.source,
					agents: Array.from(selectedAgents),
					scope: installToProject ? "project" : "global",
					install_all: installAll,
				});
			}

			setInstallResults(updatedResults);
		} catch (err) {
			captureException(err);
			const updatedResults = pendingResults.map((result) => ({
				...result,
				status: "error" as const,
				error: err instanceof Error ? err.message : String(err),
			}));
			setInstallResults(updatedResults);
		}

		setIsInstalling(false);
	};

	const handleInstall = () => runInstall(false, null);
	const handleForceInstall = () => runInstall(true, pendingSessionId);

	const handleCloseInstallModal = () => {
		setInstallModalOpen(false);
		setSelectedSkill(null);
		setSelectedAgents(new Set());
		setInstallResults([]);
		setInstallAll(false);
		setAudit(null);
		setAuditBlocked(false);
		setPendingSessionId(null);
		resetInstallTarget();
	};

	return {
		installModalOpen,
		selectedSkill,
		selectedAgents,
		setSelectedAgents,
		installResults,
		isInstalling,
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
		auditBlocked,
		handleInstallClick,
		handleInstall,
		handleForceInstall,
		handleCloseInstallModal,
	};
}
