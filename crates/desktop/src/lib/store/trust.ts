import { getStore } from ".";

// Skills the user has explicitly trusted, so the security audit stops warning
// about them in the list and detail views. Keyed by skill name.
export async function getTrustedSkills(): Promise<string[]> {
	const store = await getStore();
	return (await store.get<string[]>("trustedSkills")) ?? [];
}

export async function setTrustedSkills(skills: string[]): Promise<void> {
	const store = await getStore();
	await store.set("trustedSkills", skills);
	await store.save();
}
