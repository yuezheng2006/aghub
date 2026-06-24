import { DocumentIcon, FolderOpenIcon } from "@heroicons/react/24/outline";
import {
	Alert,
	Button,
	Card,
	FieldError,
	Fieldset,
	Form,
	Input,
	Label,
	Spinner,
	TextField,
} from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import { useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import type { ImportSkillRequest } from "../generated/dto";
import { useAgentAvailability } from "../hooks/use-agent-availability";
import { useApi } from "../hooks/use-api";
import { supportsSkillMutation } from "../lib/agent-capabilities";
import {
	importSkillMutationOptions,
	skillAuditQueryOptions,
} from "../requests/skills";
import { capture } from "../lib/analytics";
import { AgentSelector } from "./agent-selector";
import { SkillAudit } from "./skill-audit";

interface ImportSkillPanelProps {
	onDone: () => void;
	projectPath?: string;
}

interface ImportSkillFormValues {
	importPath: string;
	selectedAgents: string[];
}

export function ImportSkillPanel({
	onDone,
	projectPath,
}: ImportSkillPanelProps) {
	const { t } = useTranslation();
	const api = useApi();
	const queryClient = useQueryClient();
	const { availableAgents } = useAgentAvailability();

	const skillAgents = useMemo(
		() =>
			availableAgents.filter(
				(a) =>
					a.isUsable &&
					supportsSkillMutation(
						a,
						projectPath ? "project" : "global",
					),
			),
		[availableAgents, projectPath],
	);

	const [error, setError] = useState<string | null>(null);
	const [installed, setInstalled] = useState(false);

	const {
		control,
		handleSubmit,
		setValue,
		formState: { isSubmitting },
	} = useForm<ImportSkillFormValues>({
		mode: "onSubmit",
		reValidateMode: "onChange",
		defaultValues: {
			importPath: "",
			selectedAgents: skillAgents[0] ? [skillAgents[0].id] : [],
		},
	});

	const importMutation = useMutation({
		...importSkillMutationOptions({
			api,
			queryClient,
		}),
		onError: (error) => {
			const errorMessage =
				error instanceof Error ? error.message : String(error);
			setError(errorMessage);
		},
	});

	const importPath = useWatch({ control, name: "importPath" });
	const auditPath = importPath?.trim() || undefined;
	const { data: skillAudit, error: auditError } = useQuery({
		...skillAuditQueryOptions({ api, path: auditPath }),
	});

	// Fail closed: a still-running audit blocks submission so a problematic skill
	// can't slip through the pending window. Any non-benign verdict (or a failed
	// audit) is treated as one level — the Import button becomes "install anyway"
	// (force) so the user must deliberately override; the backend re-audits and
	// honours force_unsafe.
	const auditPending =
		Boolean(auditPath) && skillAudit === undefined && auditError == null;
	const auditFailed = Boolean(auditPath) && auditError != null;
	const canForceUnsafe =
		(skillAudit != null && skillAudit.verdict !== "benign") || auditFailed;

	// The audit card appears once a path is picked and any audit activity starts;
	// the install card opens alongside it on submit and stays through completion.
	const showAuditCard =
		Boolean(auditPath) && (auditPending || auditFailed || skillAudit != null);
	const showInstallCard = importMutation.isPending || installed;

	const handleImportClick = async (values: ImportSkillFormValues) => {
		setError(null);
		if (auditPending) {
			return;
		}
		const body: ImportSkillRequest = {
			path: values.importPath.trim(),
			force_unsafe: canForceUnsafe,
		};

		try {
			await Promise.all(
				values.selectedAgents.map((agent) =>
					importMutation.mutateAsync({
						agent,
						body,
						projectPath,
					}),
				),
			);
			capture("skill imported", {
				agents: values.selectedAgents,
				scope: projectPath ? "project" : "global",
			});
			setInstalled(true);
		} catch {
			// Error is handled by onError callback
		}
	};

	const handleSelectFile = async () => {
		const selected = await open({
			directory: false,
			multiple: false,
			filters: [
				{
					name: "Skill Files",
					extensions: ["zip", "skill", "json", "toml", "yaml", "yml"],
				},
				{ name: "All Files", extensions: ["*"] },
			],
		});
		if (selected && !Array.isArray(selected)) {
			setValue("importPath", selected, {
				shouldDirty: true,
				shouldValidate: true,
			});
		}
	};

	const handleSelectFolder = async () => {
		const selected = await open({ directory: true, multiple: false });
		if (selected && !Array.isArray(selected)) {
			setValue("importPath", selected, {
				shouldDirty: true,
				shouldValidate: true,
			});
		}
	};

	return (
		<div className="h-full w-full overflow-y-auto p-4 sm:p-6">
			{error && (
				<Alert className="mb-4" status="danger">
					<Alert.Indicator />
					<Alert.Content>
						<Alert.Description>
							{t("importError", { error })}
						</Alert.Description>
					</Alert.Content>
				</Alert>
			)}

			<Card>
				<Card.Header>
					<h2 className="text-xl font-semibold text-foreground">
						{t("importFromFile")}
					</h2>
				</Card.Header>

				<Card.Content>
					<Form
						className="space-y-4"
						validationBehavior="aria"
						onSubmit={handleSubmit(handleImportClick)}
					>
						<Fieldset>
							<Fieldset.Group>
								<Controller
									name="importPath"
									control={control}
									rules={{
										required: t("validationPathRequired"),
										validate: (value) =>
											value.trim()
												? true
												: t("validationPathRequired"),
									}}
									render={({ field, fieldState }) => (
										<TextField
											className="w-full"
											isRequired
											validationBehavior="aria"
											isInvalid={Boolean(
												fieldState.error,
											)}
										>
											<Label>
												{t("selectFileOrFolder")}
											</Label>
											<div className="flex w-full items-center gap-2">
												<Input
													className="min-w-0 flex-1"
													value={field.value}
													readOnly
													placeholder={t(
														"selectedPath",
													)}
													variant="secondary"
												/>
												<div className="flex shrink-0 flex-col gap-2 sm:flex-row">
													<Button
														type="button"
														variant="secondary"
														onPress={
															handleSelectFile
														}
													>
														<DocumentIcon
															className="size-4"
															aria-hidden="true"
														/>
														{t("file")}
													</Button>
													<Button
														type="button"
														variant="secondary"
														onPress={
															handleSelectFolder
														}
													>
														<FolderOpenIcon
															className="size-4"
															aria-hidden="true"
														/>
														{t("folder")}
													</Button>
												</div>
											</div>
											{fieldState.error && (
												<FieldError>
													{fieldState.error.message}
												</FieldError>
											)}
										</TextField>
									)}
								/>
							</Fieldset.Group>
						</Fieldset>

						{showAuditCard && (
							<Card variant="secondary">
								<Card.Content className="space-y-3">
									<p className="text-sm font-medium text-foreground">
										{t("securityAudit")}
									</p>
									{auditPending ? (
										<div className="flex items-center justify-center gap-3 py-6 text-sm text-muted">
											<Spinner size="sm" />
											{t("auditing")}
										</div>
									) : auditFailed ? (
										<Alert status="danger">
											<Alert.Indicator />
											<Alert.Content>
												<Alert.Description>
													{t("auditFailed")}
												</Alert.Description>
											</Alert.Content>
										</Alert>
									) : (
										skillAudit && (
											<>
												{skillAudit.verdict !==
													"benign" && (
													<p className="text-sm text-danger">
														{t("auditBlockedHint")}
													</p>
												)}
												<SkillAudit
													key={auditPath}
													report={skillAudit}
												/>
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
										{installed
											? t("installComplete")
											: t("installingSkills")}
									</p>
									{importMutation.isPending ? (
										<div className="flex items-center justify-center gap-3 py-6 text-sm text-muted">
											<Spinner size="sm" />
											{t("importing")}
										</div>
									) : (
										<p className="text-sm text-muted">
											{t("installSuccess")}
										</p>
									)}
								</Card.Content>
							</Card>
						)}

						<Fieldset>
							<Fieldset.Group>
								<Controller
									name="selectedAgents"
									control={control}
									rules={{
										validate: (value) =>
											value.length > 0
												? true
												: t("validationAgentsRequired"),
									}}
									render={({ field, fieldState }) => (
										<AgentSelector
											agents={skillAgents}
											selectedKeys={new Set(field.value)}
											onSelectionChange={(keys) =>
												field.onChange([...keys])
											}
											label={t("targetAgent")}
											emptyMessage={t(
												"noAgentsAvailable",
											)}
											emptyHelpText={t(
												"noAgentsAvailableHelp",
											)}
											variant="secondary"
											errorMessage={
												fieldState.error?.message
											}
										/>
									)}
								/>
							</Fieldset.Group>
						</Fieldset>

						<div className="flex justify-end gap-2 pt-2">
							{installed ? (
								<Button type="button" onPress={onDone}>
									{t("done")}
								</Button>
							) : (
								<>
									<Button
										type="button"
										variant="secondary"
										onPress={onDone}
									>
										{t("cancel")}
									</Button>
									<Button
										type="submit"
										variant={
											canForceUnsafe ? "danger" : "primary"
										}
										isDisabled={
											importMutation.isPending ||
											isSubmitting ||
											skillAgents.length === 0 ||
											auditPending
										}
									>
										{importMutation.isPending
											? t("importing")
											: auditPending
												? t("auditing")
												: canForceUnsafe
													? t("installAnyway")
													: t("import")}
									</Button>
								</>
							)}
						</div>
					</Form>
				</Card.Content>
			</Card>
		</div>
	);
}
