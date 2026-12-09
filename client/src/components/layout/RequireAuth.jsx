import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../../context/AuthContext';
import { EmptyState, PageLoader } from '../common/ui';
import { LockIcon } from '../common/Icons';

/** Gate a route on sign-in (and optionally a minimum role). The API enforces the same rules. */
export default function RequireAuth({ role, children }) {
  const { user, isLoading, isStaff, isAdmin } = useAuth();
  const location = useLocation();
  if (isLoading) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  const allowed = !role || (role === 'staff' && isStaff) || (role === 'admin' && isAdmin);
  if (!allowed) {
    return (
      <div className="container">
        <EmptyState icon={LockIcon} title="Restricted area">
          Your account does not have access to this page.
        </EmptyState>
      </div>
    );
  }
  return children;
}
