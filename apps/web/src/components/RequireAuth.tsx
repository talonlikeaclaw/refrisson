import { Navigate, Outlet } from "react-router-dom";
import { authClient } from "../lib/authClient";
import { AuthLayout } from "./AuthLayout";

export function RequireAuth() {
  const { data, isPending } = authClient.useSession();

  if (isPending) {
    return (
      <AuthLayout title="Refrisson">
        <p className="auth-status" role="status">
          Checking your session…
        </p>
      </AuthLayout>
    );
  }

  if (!data) {
    return <Navigate to="/sign-in" replace />;
  }

  return <Outlet />;
}
