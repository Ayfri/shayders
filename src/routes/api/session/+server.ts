import type { RequestHandler } from './$types';

/** Logout: the cookie is `HttpOnly`, so only the server can drop it. */
export const DELETE: RequestHandler = ({ locals }) => {
	locals.session.end();
	return new Response(null, { status: 204 });
};
