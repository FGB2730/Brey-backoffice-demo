import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "./api";

export type OperatorRole = "viewer" | "operator" | "admin";

export type Me = {
  id: string;
  email: string;
  role: OperatorRole;
  isActive: boolean;
};

// The operator's role/identity comes exclusively from the verified server-side
// session via GET /api/me — never from client-side state. The UI uses this to
// decide which actions to render; the API independently enforces the same role
// on every mutation, so the frontend gating is purely cosmetic.
export function useMe() {
  return useQuery<Me>({
    queryKey: ["me"],
    queryFn: () => api.get<Me>("/me"),
    staleTime: 5 * 60 * 1000,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return false;
      return failureCount < 3;
    },
  });
}
