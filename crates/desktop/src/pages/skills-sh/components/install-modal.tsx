import { Button, Checkbox, Label, Modal } from "@heroui/react";
import { useTranslation } from "react-i18next";
import { AgentSelector } from "../../../components/agent-selector";
import { InstallTargetSelector } from "../../../components/install-target-selector";
import { ResultStatusItem } from "../../../components/result-status-item";
import { SkillAudit } from "../../../components/skill-audit";
import { SkillInfoCard } from "../../../components/skill-info-card";
import type { AuditReportDto, MarketSkill } from "../../../generated/dto";
import type { InstallResult } from "../../../lib/install-utils";
import type { Project } from "../../../lib/store";

interface InstallModalProps {
	isOpen: boolean;
	selectedSkill: MarketSkill | null;
	selectedAgents: Set<string>;
	onSelectedAgentsChange: (agents: Set<string>) => void;
	installResults: InstallResult[];
	isInstalling: boolean;
	skillAgents: ReturnType<
		typeof import("../hooks/use-skill-install").useSkillInstall
	>["skillAgents"];
	installAll: boolean;
	onInstallAllChange: (value: boolean) => void;
	installToProject: boolean;
	canInstallToProject: boolean;
	onInstallToProjectChange: (value: boolean) => void;
	selectedProjectId: string | null;
	onSelectedProjectIdChange: (id: string | null) => void;
	projects: Project[];
	audit: AuditReportDto | null;
	auditBlocked: boolean;
	onClose: () => void;
	onInstall: () => void;
	onForceInstall: () => void;
}

export function InstallModal({
	isOpen,
	selectedSkill,
	selectedAgents,
	onSelectedAgentsChange,
	installResults,
	isInstalling,
	skillAgents,
	installAll,
	onInstallAllChange,
	installToProject,
	canInstallToProject,
	onInstallToProjectChange,
	selectedProjectId,
	onSelectedProjectIdChange,
	projects,
	audit,
	auditBlocked,
	onClose,
	onInstall,
	onForceInstall,
}: InstallModalProps) {
	const { t } = useTranslation();

	// View precedence: audit-blocked → results → agent picker.
	const showBlocked = auditBlocked;
	const showResults = !showBlocked && installResults.length > 0;
	const showPicker = !showBlocked && !showResults;

	return (
		<Modal.Backdrop isOpen={isOpen} onOpenChange={onClose}>
			<Modal.Container>
				<Modal.Dialog className="max-w-md">
					<Modal.CloseTrigger />
					<Modal.Header>
						<Modal.Heading>{t("installSkill")}</Modal.Heading>
					</Modal.Header>

					<Modal.Body className="p-2">
						{selectedSkill && (
							<SkillInfoCard
								name={
									installAll ? undefined : selectedSkill.name
								}
								source={selectedSkill.source}
								className="mb-4"
							/>
						)}

						{showPicker && (
							<div className="space-y-4">
								<p className="text-sm text-muted">
									{t("selectAgentsForSkill")}
								</p>
								<AgentSelector
									agents={skillAgents}
									selectedKeys={selectedAgents}
									onSelectionChange={onSelectedAgentsChange}
									emptyMessage={t("noTargetAgents")}
									showSelectedIcon
									variant="secondary"
								/>

								<Checkbox
									value="installAll"
									isSelected={installAll}
									onChange={(isSelected) =>
										onInstallAllChange(isSelected)
									}
									variant="secondary"
								>
									<Checkbox.Control>
										<Checkbox.Indicator />
									</Checkbox.Control>
									<Checkbox.Content className="flex flex-col items-start gap-0.5">
										<Label className="text-sm font-medium">
											{t("installAllSkills")}
										</Label>
										<span className="text-xs text-muted">
											{t("installAllSkillsDescription")}
										</span>
									</Checkbox.Content>
								</Checkbox>

								<InstallTargetSelector
									installToProject={installToProject}
									onInstallToProjectChange={
										onInstallToProjectChange
									}
									selectedProjectId={selectedProjectId}
									onSelectedProjectIdChange={
										onSelectedProjectIdChange
									}
									projects={projects}
									canInstallToProject={canInstallToProject}
								/>
							</div>
						)}

						{showBlocked && audit && (
							<div className="space-y-3">
								<p className="text-sm text-danger">
									{t("auditBlockedHint")}
								</p>
								<SkillAudit report={audit} />
							</div>
						)}

						{showResults && (
							<div className="space-y-3">
								{audit && <SkillAudit report={audit} />}
								{installResults.map((result) => (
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
						{showPicker && (
							<>
								<Button slot="close" variant="secondary">
									{t("cancel")}
								</Button>
								<Button
									onPress={onInstall}
									isDisabled={
										selectedAgents.size === 0 ||
										isInstalling ||
										(installToProject && !selectedProjectId)
									}
								>
									{isInstalling
										? t("installing")
										: t("install")}
								</Button>
							</>
						)}
						{showBlocked && (
							<>
								<Button slot="close" variant="secondary">
									{t("cancel")}
								</Button>
								<Button
									onPress={onForceInstall}
									isDisabled={isInstalling}
								>
									{isInstalling
										? t("installing")
										: t("installAnyway")}
								</Button>
							</>
						)}
						{showResults && (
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
