import { Navigate, Outlet } from "react-router-dom";
import { authClient } from "../lib/authClient";
import { useOnlineStatus } from "../lib/online";
import { AuthLayout } from "./AuthLayout";

export function RequireAuth() {
  const { data, isPending } = authClient.useSession();
  const online = useOnlineStatus();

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
    if (!online) {
      return <Outlet />;
    }
    return <Navigate to="/sign-in" replace />;
  }

  return <Outlet />;
}
