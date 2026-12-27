import { ClientResponseError } from 'pocketbase';

const FIELD_LABELS: Record<string, string> = { email: 'Email', name: 'Username', password: 'Password', passwordConfirm: 'Password confirmation' };

/** PocketBase's own message is only "Failed to create record.", the reasons are in its per-field errors. */
export function describeFormError(error: unknown, fallback: string): string {
	const fields: Record<string, { code: string; message: string }> = error instanceof ClientResponseError ? (error.response.data ?? {}) : {};
	if (fields.token) return 'This link has expired or was already used, ask for a new one.';
	const reasons = Object.entries(fields).map(([field, { code, message }]) =>
		field === 'email' && code === 'validation_not_unique' ? 'This email already has an account.' : `${FIELD_LABELS[field] ?? field}: ${message}`,
	);
	return reasons.join(' ') || (error instanceof Error ? error.message : fallback);
}
