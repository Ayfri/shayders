import { PUBLIC_POCKETBASE_URL } from '$app/env/public';
import type { UsersResponse } from '#lib/pocketbase-types.js';

/** What the layout load declares, invalidating it reloads the signed-in user. */
export const SESSION_DEPENDENCY = 'app:session';

export interface AuthUser {
	avatar: string | null;
	email: string;
	id: string;
	name: string;
	username: string;
	verified: boolean;
}

type AuthUserSource = Pick<UsersResponse, 'email' | 'id' | 'username'> & {
	avatar?: string | null;
	name?: string;
	verified?: boolean;
};

export function toAuthUser(record: AuthUserSource | null): AuthUser | null {
	return record && {
		avatar: record.avatar || null,
		email: record.email,
		id: record.id,
		name: record.name ?? '',
		username: record.username,
		verified: record.verified ?? false,
	};
}

/** PocketBase's file URL, built by hand so the browser doesn't ship the SDK. */
export function getAvatarUrl(user: { avatar?: string | null; id: string }): string | null {
	return user.avatar ? `${PUBLIC_POCKETBASE_URL.replace(/\/$/, '')}/api/files/users/${user.id}/${user.avatar}` : null;
}
