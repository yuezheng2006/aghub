import { Alert, Button, Card, Checkbox, Modal, Spinner } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AuditReportDto, TransportDto } from "../generated/dto";
import { useAgentAvailability } from "../hooks/use-agent-availability";
import { useApi } from "../hooks/use-api";
import { useInstallTarget } from "../hooks/use-install-target";
import { supportsMcp, supportsSkillMutation } from "../lib/agent-capabilities";
import {
	type DeepLinkImportIntent,
	formatTransportSummary,
} from "../lib/deep-link";
import { buildPendingResults, type InstallResult } from "../lib/install-utils";
import { queryKeys } from "../requests/keys";
import { capture } from "../lib/analytics";
import { AgentSelector } from "./agent-selector";
import { InstallTargetSelector } from "./install-target-selector";
import { ResultStatusItem } from "./result-status-item";
import { SkillAudit } from "./skill-audit";
import { SkillInfoCard } from "./skill-info-card";

interface DeepLinkImportModalProps {
	intent: DeepLinkImportIntent | null;
	onComplete: () => void;
}

interface McpInstallVariables {
	intent: Extract<DeepLinkImportIntent, { kind: "mcp-config-install" }>;
	selectedAgents: Set<string>;
	installToProject: boolean;
	selectedProject: { id: string; path: string } | null;
}

/**
 * The skill install runs in two visible phases so the audit precedes any write:
 * `auditing` (clone + audit) → either install straight away (Benign) or `review`
 * (non-benign asks to force) → `installing` → `done`. MCP installs stay on the
 * plain mutation and skip the audit card entirely.
 */
type SkillPhase = "idle" | "auditing" | "review" | "installing" | "done";

function transportLabel(transport: TransportDto): string {
	if (transport.type === "streamable_http") {
		return "Streamable HTTP";
	}

	return transport.type.toUpperCase();
}

function hasMapEntries(value: Record<string, string> | null): boolean {
	return Boolean(value && Object.keys(value).length > 0);
}

function formatReviewValue(value: unknown): string {
	if (Array.isArray(value)) {
		return value.length > 0 ? JSON.stringify(value, null, 2) : "[]";
	}

	if (value && typeof value === "object") {
		return JSON.stringify(value, null, 2);
	}

	return String(value);
}

interface TransportReviewFieldProps {
	label: string;
	value: string;
}

function TransportReviewField({ label, value }: TransportReviewFieldProps) {
	return (
		<div className="space-y-1">
			<p className="text-muted">{label}</p>
			<pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-secondary px-3 py-2 font-mono text-xs text-foreground">
				{value}
			</pre>
		</div>
	);
}

export function DeepLinkImportModal({
	intent,
	onComplete,
}: DeepLinkImportModalProps) {
	const { t } = useTranslation();
	const queryClient = useQueryClient();
	const api = useApi();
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

	const [selectedAgents, setSelectedAgents] = useState<Set<string>>(
		() => new Set(),
	);
	const [hasExecutableConsent, setHasExecutableConsent] = useState(false);
	const [skillPhase, setSkillPhase] = useState<SkillPhase>("idle");
	const [audit, setAudit] = useState<AuditReportDto | null>(null);
	const [pendingSessionId, setPendingSessionId] = useState<string | null>(
		null,
	);
	const [skillResults, setSkillResults] = useState<InstallResult[]>([]);
	const [skillError, setSkillError] = useState<string | null>(null);

	const compatibleAgents = useMemo(() => {
		if (!intent) {
			return [];
		}

		if (intent.kind === "skill-market-install") {
			return availableAgents.filter(
				(agent) =>
					agent.isUsable &&
					supportsSkillMutation(
						agent,
						installToProject ? "project" : "global",
					),
			);
		}

		return availableAgents.filter(
			(agent) => agent.isUsable && supportsMcp(agent),
		);
	}, [availableAgents, installToProject, intent]);

	const defaultSelectedAgents = useMemo<Set<string>>(() => {
		return compatibleAgents[0]
			? new Set([compatibleAgents[0].id])
			: new Set();
	}, [compatibleAgents]);

	const mcpInstallMutation = useMutation<
		InstallResult[],
		Error,
		McpInstallVariables
	>({
		mutationFn: async (variables: McpInstallVariables) => {
			const scope = variables.installToProject ? "project" : "global";
			const projectRoot = variables.selectedProject?.path;
			const body = {
				name: variables.intent.name,
				transport: variables.intent.transport,
				timeout: variables.intent.timeout ?? null,
			};

			await Promise.all(
				Array.from(variables.selectedAgents).map((agent) =>
					api.mcps.create(agent, scope, body, projectRoot),
				),
			);

			return buildPendingResults(
				variables.selectedAgents,
				compatibleAgents,
			).map((result) => ({ ...result, status: "success" as const }));
		},
		onSuccess: (_results, variables) => {
			queryClient.invalidateQueries({ queryKey: queryKeys.mcps.all() });
			capture("deep link imported", {
				import_kind: "mcp",
				agents: Array.from(variables.selectedAgents),
				scope: variables.installToProject ? "project" : "global",
			});
		},
	});

	const isSkillInstall = intent?.kind === "skill-market-install";

	// Phase 2 — actually install, reusing the clone the audit already made.
	// Benign reaches here automatically; non-benign only after "install anyway".
	const runInstall = async (force: boolean, sessionId: string | null) => {
		if (!intent || intent.kind !== "skill-market-install") {
			return;
		}
		const base = {
			source: intent.source,
			agents: Array.from(selectedAgents),
			skills: [intent.name],
			scope: installToProject ? "project" : "global",
			project_path: selectedProject?.path ?? null,
			install_all: false,
		};
		const pendingResults = buildPendingResults(
			selectedAgents,
			compatibleAgents,
		);
		setSkillResults(pendingResults);
		setSkillError(null);
		setSkillPhase("installing");
		try {
			const response = await api.skills.install({
				...base,
				force_unsafe: force,
				session_id: sessionId,
				audit_only: false,
			});
			setAudit(response.audit ?? null);
			// A re-audit block (only on the benign auto-path) drops back to
			// review so the user can still force, never a dead-end.
			if (response.audit_blocked) {
				setPendingSessionId(response.session_id ?? sessionId);
				setSkillPhase("review");
				return;
			}
			setSkillResults(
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
			setSkillPhase("done");
			if (response.success) {
				queryClient.invalidateQueries({
					queryKey: queryKeys.skills.all(),
				});
				capture("deep link imported", {
					import_kind: "skill",
					agents: Array.from(selectedAgents),
					scope: installToProject ? "project" : "global",
				});
			}
		} catch (err) {
			setSkillError(err instanceof Error ? err.message : String(err));
			setSkillPhase(sessionId ? "review" : "idle");
		}
	};

	// Phase 1 — audit only. Clone + audit, show the verdict, then act per policy.
	const runSkillAudit = async () => {
		if (!intent || intent.kind !== "skill-market-install") {
			return;
		}
		setSkillError(null);
		setSkillPhase("auditing");
		try {
			const response = await api.skills.install({
				source: intent.source,
				agents: Array.from(selectedAgents),
				skills: [intent.name],
				scope: installToProject ? "project" : "global",
				project_path: selectedProject?.path ?? null,
				install_all: false,
				force_unsafe: false,
				session_id: null,
				audit_only: true,
			});
			setAudit(response.audit ?? null);
			setPendingSessionId(response.session_id ?? null);
			const verdict = response.audit?.verdict;
			if (!verdict || verdict === "benign") {
				await runInstall(false, response.session_id ?? null);
			} else {
				setSkillPhase("review");
			}
		} catch (err) {
			setSkillError(err instanceof Error ? err.message : String(err));
			setSkillPhase("idle");
		}
	};

	const handleInstall = () => {
		if (!intent) {
			return;
		}
		if (intent.kind === "skill-market-install") {
			if (skillPhase === "auditing" || skillPhase === "installing") {
				return;
			}
			runSkillAudit();
			return;
		}
		if (mcpInstallMutation.isPending || mcpInstallMutation.isSuccess) {
			return;
		}
		mcpInstallMutation.mutate({
			intent,
			selectedAgents,
			installToProject,
			selectedProject,
		});
	};

	const resetSkillState = () => {
		setSkillPhase("idle");
		setAudit(null);
		setPendingSessionId(null);
		setSkillResults([]);
		setSkillError(null);
	};

	const handleClose = () => {
		if (!intent) {
			onComplete();
			return;
		}
		setSelectedAgents(new Set());
		setHasExecutableConsent(false);
		mcpInstallMutation.reset();
		resetSkillState();
		resetInstallTarget();
		onComplete();
	};

	const handleModalOpenChange = (isOpen: boolean) => {
		if (!isOpen) {
			handleClose();
		} else if (isOpen && intent) {
			setSelectedAgents(defaultSelectedAgents);
			setHasExecutableConsent(false);
			mcpInstallMutation.reset();
			resetSkillState();
			resetInstallTarget();
		}
	};

	const isInstalling = isSkillInstall
		? skillPhase === "installing"
		: mcpInstallMutation.isPending;
	const mcpResults = mcpInstallMutation.data ?? [];
	const results: InstallResult[] = isSkillInstall ? skillResults : mcpResults;
	const error =
		(isSkillInstall ? skillError : mcpInstallMutation.error?.message) ??
		null;
	const requiresExecutableConsent =
		intent?.kind === "mcp-config-install" &&
		intent.transport.type === "stdio";
	// The audit card surfaces the moment the skill flow starts: a spinner while
	// the audit is in flight, the verdict once it lands. It stays through the
	// install card so both steps are shown at once.
	const showAuditCard = isSkillInstall && skillPhase !== "idle";
	const showInstallCard =
		isSkillInstall &&
		(skillPhase === "installing" || skillPhase === "done");
	const showPicker = isSkillInstall
		? skillPhase === "idle"
		: mcpResults.length === 0 && !mcpInstallMutation.isPending;

	return (
		<Modal.Backdrop
			isOpen={Boolean(intent)}
			onOpenChange={handleModalOpenChange}
		>
			<Modal.Container>
				<Modal.Dialog className="max-w-md">
					<Modal.CloseTrigger />
					<Modal.Header>
						<Modal.Heading>{t("reviewImport")}</Modal.Heading>
					</Modal.Header>

					<Modal.Body className="space-y-4 p-2">
						{error && (
							<Alert status="danger">
								<Alert.Indicator />
								<Alert.Content>
									<Alert.Description>
										{error}
									</Alert.Description>
								</Alert.Content>
							</Alert>
						)}

						{intent?.kind === "skill-market-install" && (
							<div className="space-y-3">
								<SkillInfoCard
									name={intent.title || intent.name}
									source={intent.source}
								/>
								{intent.description && (
									<p className="text-sm text-muted">
										{intent.description}
									</p>
								)}
								{intent.author && (
									<p className="text-xs text-muted">
										{t("author")}: {intent.author}
									</p>
								)}
							</div>
						)}

						{intent?.kind === "mcp-config-install" && (
							<div className="space-y-3">
								{requiresExecutableConsent && (
									<Alert status="warning">
										<Alert.Indicator />
										<Alert.Content>
											<Alert.Title>
												{t("executableMcpWarningTitle")}
											</Alert.Title>
											<Alert.Description>
												{t(
													"executableMcpWarningDescription",
												)}
											</Alert.Description>
										</Alert.Content>
									</Alert>
								)}
								<Card>
									<Card.Header>
										<div>
											<p className="text-sm text-muted">
												{t("mcp")}
											</p>
											<h3 className="break-all text-base font-semibold">
												{intent.name}
											</h3>
										</div>
									</Card.Header>
									<Card.Content className="space-y-3 text-sm">
										<div className="flex items-center justify-between gap-3">
											<span className="text-muted">
												{t("type")}
											</span>
											<span>
												{transportLabel(
													intent.transport,
												)}
											</span>
										</div>
										<div className="space-y-1">
											<p className="text-muted">
												{t("details")}
											</p>
											<p className="break-all rounded-lg bg-surface-secondary px-3 py-2 text-foreground">
												{formatTransportSummary(
													intent.transport,
												)}
											</p>
										</div>
										<div className="space-y-2">
											{intent.transport.type ===
											"stdio" ? (
												<>
													<TransportReviewField
														label={t("command")}
														value={
															intent.transport
																.command
														}
													/>
													<TransportReviewField
														label={t("args")}
														value={formatReviewValue(
															intent.transport
																.args,
														)}
													/>
													<TransportReviewField
														label={t("env")}
														value={
															hasMapEntries(
																intent.transport
																	.env,
															)
																? formatReviewValue(
																		intent
																			.transport
																			.env,
																	)
																: t("noEnvVars")
														}
													/>
												</>
											) : (
												<>
													<TransportReviewField
														label={t("url")}
														value={
															intent.transport.url
														}
													/>
													<TransportReviewField
														label={t("headers")}
														value={
															hasMapEntries(
																intent.transport
																	.headers,
															)
																? formatReviewValue(
																		intent
																			.transport
																			.headers,
																	)
																: t("noHeaders")
														}
													/>
												</>
											)}
											{intent.timeout !== undefined && (
												<TransportReviewField
													label={t("timeout")}
													value={t("timeoutSeconds", {
														seconds: intent.timeout,
													})}
												/>
											)}
										</div>
									</Card.Content>
								</Card>
								{requiresExecutableConsent &&
									mcpResults.length === 0 && (
										<Checkbox
											variant="secondary"
											isSelected={hasExecutableConsent}
											onChange={setHasExecutableConsent}
										>
											<Checkbox.Control>
												<Checkbox.Indicator />
											</Checkbox.Control>
											<Checkbox.Content className="text-sm">
												{t("confirmExecutableMcp")}
											</Checkbox.Content>
										</Checkbox>
									)}
							</div>
						)}

						{showAuditCard && (
							<Card variant="secondary">
								<Card.Content className="space-y-3">
									<p className="text-sm font-medium text-foreground">
										{t("securityAudit")}
									</p>
									{skillPhase === "auditing" && !audit ? (
										<div className="flex items-center justify-center gap-3 py-6 text-sm text-muted">
											<Spinner size="sm" />
											{t("auditing")}
										</div>
									) : (
										audit && (
											<>
												{skillPhase === "review" && (
													<p className="text-sm text-danger">
														{t("auditBlockedHint")}
													</p>
												)}
												<SkillAudit report={audit} />
											</>
										)
									)}
								</Card.Content>
							</Card>
						)}

						{showInstallCard && (
							<Card variant="secondary">
								<Card.Content className="space-y-3">
									<p className="text-sm font-medium text-foreground">
										{skillPhase === "done"
											? t("installComplete")
											: t("installingSkills")}
									</p>
									{results.map((result) => (
										<ResultStatusItem
											key={result.agentId}
											displayName={result.displayName}
											status={result.status}
											statusText={
												result.status === "pending"
													? t("installing")
													: result.status ===
														  "success"
														? t("installSuccess")
														: ""
											}
											error={result.error}
										/>
									))}
								</Card.Content>
							</Card>
						)}

						{showPicker && (
							<div className="space-y-4">
								<p className="text-sm text-muted">
									{intent?.kind === "mcp-config-install"
										? t("selectAgentsForMcp")
										: t("selectAgentsForSkill")}
								</p>
								<AgentSelector
									agents={compatibleAgents}
									selectedKeys={selectedAgents}
									onSelectionChange={setSelectedAgents}
									label={t("targetAgent")}
									emptyMessage={t("noTargetAgents")}
									showSelectedIcon
									variant="secondary"
								/>
								<InstallTargetSelector
									installToProject={installToProject}
									onInstallToProjectChange={
										setInstallToProject
									}
									selectedProjectId={selectedProjectId}
									onSelectedProjectIdChange={
										setSelectedProjectId
									}
									projects={projects}
									canInstallToProject={canInstallToProject}
								/>
							</div>
						)}

						{!isSkillInstall && mcpResults.length > 0 && (
							<div className="space-y-3">
								{mcpResults.map((result) => (
									<ResultStatusItem
										key={result.agentId}
										displayName={result.displayName}
										status={result.status}
										statusText={
											result.status === "pending"
												? t("installing")
												: result.status === "success"
													? t("installSuccess")
													: ""
										}
										error={result.error}
									/>
								))}
							</div>
						)}
					</Modal.Body>

					<Modal.Footer>
						{isSkillInstall ? (
							skillPhase === "review" ? (
								<>
									<Button slot="close" variant="secondary">
										{t("cancel")}
									</Button>
									<Button
										variant="danger"
										onPress={() =>
											runInstall(true, pendingSessionId)
										}
									>
										{t("installAnyway")}
									</Button>
								</>
							) : skillPhase === "auditing" ? (
								<>
									<Button slot="close" variant="secondary">
										{t("cancel")}
									</Button>
									<Button isDisabled>{t("auditing")}</Button>
								</>
							) : skillPhase === "installing" ? (
								<Button isDisabled>{t("installing")}</Button>
							) : skillPhase === "done" ? (
								<Button slot="close" variant="secondary">
									{t("done")}
								</Button>
							) : (
								<>
									<Button slot="close" variant="secondary">
										{t("cancel")}
									</Button>
									<Button
										onPress={handleInstall}
										isDisabled={
											selectedAgents.size === 0 ||
											(installToProject &&
												!selectedProject)
										}
									>
										{t("install")}
									</Button>
								</>
							)
						) : mcpResults.length === 0 ? (
							<>
								<Button slot="close" variant="secondary">
									{t("cancel")}
								</Button>
								<Button
									onPress={handleInstall}
									isDisabled={
										selectedAgents.size === 0 ||
										isInstalling ||
										(requiresExecutableConsent &&
											!hasExecutableConsent) ||
										(installToProject && !selectedProject)
									}
								>
									{isInstalling
										? t("installing")
										: t("install")}
								</Button>
							</>
						) : (
							<Button slot="close" variant="secondary">
								{t("done")}
							</Button>
						)}
					</Modal.Footer>
				</Modal.Dialog>
			</Modal.Container>
		</Modal.Backdrop>
	);
}
