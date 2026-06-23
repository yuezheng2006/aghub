import { ShieldCheckIcon } from "@heroicons/react/24/solid";
import { Button, Card } from "@heroui/react";
import { useTranslation } from "react-i18next";
import { useTrustedSkills } from "../../hooks/use-trusted-skills";

export default function SecurityPanel() {
	const { t } = useTranslation();
	const { trustedSkills, setSkillTrusted } = useTrustedSkills();
	const names = [...trustedSkills].sort((a, b) => a.localeCompare(b));

	return (
		<Card>
			<Card.Content className="space-y-4 p-4">
				<div className="space-y-1">
					<h3 className="text-sm font-medium text-foreground">
						{t("trustedSkills")}
					</h3>
					<p className="text-xs text-muted">
						{t("trustedSkillsDescription")}
					</p>
				</div>

				{names.length === 0 ? (
					<p className="py-6 text-center text-sm text-muted">
						{t("noTrustedSkills")}
					</p>
				) : (
					<ul className="space-y-2">
						{names.map((name) => (
							<li
								key={name}
								className="flex items-center justify-between gap-3 rounded-lg border border-separator px-3 py-2"
							>
								<span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
									<ShieldCheckIcon className="size-4 shrink-0 text-success" />
									<span className="truncate">{name}</span>
								</span>
								<Button
									variant="ghost"
									size="sm"
									onPress={() => setSkillTrusted(name, false)}
								>
									{t("untrustSkill")}
								</Button>
							</li>
						))}
					</ul>
				)}
			</Card.Content>
		</Card>
	);
}
