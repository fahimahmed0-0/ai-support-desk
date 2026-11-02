import type { MeDto, MemberRole } from "@support-desk/shared";
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "./api.ts";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api<MeDto>("/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 30_000,
  });
}

/** The roles that may see a page or action, mirroring the server's checks. */
export const MANAGERS: MemberRole[] = ["owner", "admin"];

export function can(role: MemberRole | null | undefined, allowed: MemberRole[]): boolean {
  return !!role && allowed.includes(role);
}
