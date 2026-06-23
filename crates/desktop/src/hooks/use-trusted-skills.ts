import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { getTrustedSkills, setTrustedSkills } from "../lib/store";

/**
 * User-trusted skills (by name). A trusted skill is treated as clean by the
 * audit UI — the list/detail stop warning about it — so an already-installed,
 * legitimately-flagged skill can be acknowledged once. Backed by plugin-store,
 * mirroring {@link useFavorites}.
 */
export function useTrustedSkills() {
	const queryClient = useQueryClient();

	const { data: trustedSkills = [] } = useQuery({
		queryKey: ["trustedSkills"],
		queryFn: getTrustedSkills,
	});

	const trustedSet = useMemo(() => new Set(trustedSkills), [trustedSkills]);

	const isSkillTrusted = useCallback(
		(name: string) => trustedSet.has(name),
		[trustedSet],
	);

	const setSkillTrusted = useCallback(
		async (name: string, trusted: boolean) => {
			const next = new Set(trustedSet);
			if (trusted) next.add(name);
			else next.delete(name);

			const arr = Array.from(next);
			queryClient.setQueryData(["trustedSkills"], arr);
			await setTrustedSkills(arr);
		},
		[trustedSet, queryClient],
	);

	return {
		trustedSkills: trustedSet,
		isSkillTrusted,
		setSkillTrusted,
	};
}
