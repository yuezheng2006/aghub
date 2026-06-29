import { Button, Modal, toast } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { AvailableAgent } from "../contexts/agent-availability";
import type { McpResponse } from "../generated/dto";
import { useAgentAvailability } from "../hooks/use-agent-availability";
import { useApi } from "../hooks/use-api";
import { supportsMcp, supportsMcpScope } from "../lib/agent-capabilities";
import { cn } from "../lib/utils";
import { reconcileMcpsMutationOptions } from "../requests/mcps";
import { AgentSelector } from "./agent-selector";

type AgentCapabilityRequirement = keyof AvailableAgent["capabilities"] | "mcp";

const EMPTY_CAPABILITIES: AgentCapabilityRequirement[] = [];

interface ManageAgentsDialogProps {
	group: {
		mergeKey: string;
		transport: McpResponse["transport"];
		items: McpResponse[];
	};
	isOpen: boolean;
	onClose: () => void;
	projectPath?: string;
	requiredCapabilities?: AgentCapabilityRequirement[];
}

export function ManageAgentsDialog({
	group,
	isOpen,
	onClose,
	projectPath,
	requiredCapabilities = EMPTY_CAPABILITIES,
}: ManageAgentsDialogProps) {
	const { t } = useTranslation();
	const api = useApi();
	const queryClient = useQueryClient();
	const { availableAgents } = useAgentAvailability();
	const reconcileMutation = useMutation(
		reconcileMcpsMutationOptions({
			api,
			queryClient,
		}),
	);

	const supportsRequirements = useCallback(
		(agent: AvailableAgent) =>
			requiredCapabilities.every((capability) => {
				if (capability === "mcp") {
					return supportsMcp(agent);
				}
				return Boolean(agent.capabilities[capability]);
			}),
		[requiredCapabilities],
	);

	const hasValidGroup = group?.items && Array.isArray(group.items);

	const installedAgentIds = useMemo(() => {
		if (!hasValidGroup) return new Set<string>();
		return new Set(group.items.map((item) => item.agent ?? "default"));
	}, [hasValidGroup, group]);

	const usableAgents = useMemo(
		() =>
			(availableAgents ?? []).filter(
				(a) =>
					a?.isUsable &&
					supportsRequirements(a) &&
					supportsMcpScope(a, projectPath ? "project" : "global"),
			),
		[availableAgents, projectPath, supportsRequirements],
	);

	const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
	const [selectedAgents, setSelectedAgents] = useState<string[]>([]);
	const [isApplying, setIsApplying] = useState(false);

	if (isOpen !== prevIsOpen) {
		setPrevIsOpen(isOpen);
		if (isOpen) {
			setSelectedAgents(Array.from(installedAgentIds));
			setIsApplying(false);
		}
	}

	const selectedSet = useMemo(() => new Set(selectedAgents), [selectedAgents]);

	const hasChanges = useMemo(() => {
		const toInstall = selectedAgents.filter(
			(id) => !installedAgentIds.has(id),
		);
		const toUninstall = Array.from(installedAgentIds).filter(
			(id) => !selectedSet.has(id),
		);
		return toInstall.length > 0 || toUninstall.length > 0;
	}, [selectedAgents, installedAgentIds, selectedSet]);

	const onCloseAndReset = () => {
		setIsApplying(false);
		onClose();
	};

	const handleApply = async () => {
		if (!hasValidGroup || group.items.length === 0) {
			toast.danger(t("invalidConfiguration"));
			return;
		}

		setIsApplying(true);
		const primary = group.items[0];

		if (!primary?.name || !primary.transport) {
			toast.danger(t("invalidMcpConfiguration"));
			setIsApplying(false);
			return;
		}

		const primaryAgent = primary.agent ?? "claude";
		const sourceAgentItem =
			group.items.find(
				(item) => (item.agent ?? "default") === primaryAgent,
			) ?? primary;

		const toInstall = selectedAgents.filter(
			(id) => !installedAgentIds.has(id),
		);
		const toUninstall = Array.from(installedAgentIds).filter(
			(id) => !selectedSet.has(id),
		);

		try {
			const result = await reconcileMutation.mutateAsync({
				source: {
					agent: sourceAgentItem.agent ?? "claude",
					scope:
						sourceAgentItem.source === "project"
							? "project"
							: "global",
					project_root: projectPath ?? null,
					name: primary.name,
				},
				added: toInstall.length > 0 ? toInstall : null,
				removed: toUninstall.length > 0 ? toUninstall : null,
			});

			if (result.failed_count === 0) {
				toast.success(
					t("agentChangesApplied", { count: result.success_count }),
				);
				onCloseAndReset();
			} else {
				toast.danger(
					t("agentChangesFailed", {
						success: result.success_count,
						failed: result.failed_count,
					}),
				);
			}
		} catch (err) {
			const errorMessage =
				err instanceof Error ? err.message : t("unknownError");
			toast.danger(errorMessage);
		} finally {
			setIsApplying(false);
		}
	};

	return (
		<Modal.Backdrop isOpen={isOpen} onOpenChange={onCloseAndReset}>
			<Modal.Container>
				<Modal.Dialog className="w-[calc(100vw-2rem)] max-w-md sm:max-w-lg">
					<Modal.CloseTrigger />
					<Modal.Header>
						<Modal.Heading>{t("manageAgents")}</Modal.Heading>
					</Modal.Header>

					<Modal.Body className="p-4">
						{!hasValidGroup ? (
							<p className="text-sm text-muted">
								{t("invalidConfiguration")}
							</p>
						) : (
							<div
								className={cn(
									"transition-opacity",
									isApplying && "opacity-50",
								)}
							>
								<AgentSelector
									agents={usableAgents}
									selectedKeys={selectedSet}
									onSelectionChange={(keys) =>
										setSelectedAgents([...keys])
									}
									label={t("selectAgentsForMcp")}
									emptyMessage={t("noTargetAgents")}
									showSelectedIcon
									variant="secondary"
								/>
							</div>
						)}
					</Modal.Body>

					<Modal.Footer>
						<Button
							slot="close"
							variant="secondary"
							isDisabled={isApplying}
						>
							{t("cancel")}
						</Button>
						<Button
							onPress={handleApply}
							isDisabled={!hasChanges || isApplying}
						>
							{isApplying ? t("applying") : t("applyChanges")}
						</Button>
					</Modal.Footer>
				</Modal.Dialog>
			</Modal.Container>
		</Modal.Backdrop>
	);
}
