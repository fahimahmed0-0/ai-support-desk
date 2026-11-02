import { organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { API_URL } from "./api.ts";

export const authClient = createAuthClient({
  baseURL: API_URL || window.location.origin,
  basePath: "/api/auth",
  plugins: [organizationClient()],
});

/** Better Auth returns { data, error }; this turns an error into a thrown Error. */
export async function unwrap<T>(
  promise: Promise<{ data: T | null; error: { message?: string; status?: number } | null }>,
): Promise<T> {
  const { data, error } = await promise;
  if (error) throw new Error(error.message || "Something went wrong");
  return data as T;
}
