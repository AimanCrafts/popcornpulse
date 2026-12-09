/** Page header used by every back-office screen. */
export default function AdminHeader({ title, subtitle, actions }) {
  return (
    <header className="admin-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="admin-actions">{actions}</div>}
    </header>
  );
}
