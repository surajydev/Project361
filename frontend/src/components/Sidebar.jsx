import { LayoutDashboard, ListChecks, Activity, X } from 'lucide-react';
import { StatePill } from './Badges';

const NAV = [
  { page: 'dashboard', href: '#/', label: 'Dashboard', icon: LayoutDashboard },
  { page: 'tasks', href: '#/tasks', label: 'Tasks', icon: ListChecks },
  { page: 'devops', href: '#/devops', label: 'DevOps Status', icon: Activity }
];

export default function Sidebar({ current, open, onClose, backend }) {
  const state = backend.checking && !backend.lastChecked ? 'unknown' : backend.online ? 'ok' : 'down';
  const label = state === 'unknown' ? 'Checking API…' : backend.online ? 'API online' : 'API unreachable';

  return (
    <>
      <div className={`sidebar-scrim ${open ? 'visible' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="Main navigation">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            TM
          </div>
          <div>
            <div className="brand-name">DevOps TaskManager</div>
            <div className="brand-sub">INT361 · CI/CD · Docker · AWS</div>
          </div>
          <button className="icon-btn sidebar-close" onClick={onClose} aria-label="Close navigation">
            <X size={18} />
          </button>
        </div>

        <nav className="nav">
          {NAV.map(({ page, href, label: text, icon: Icon }) => (
            <a key={page} href={href} className={`nav-link ${current === page ? 'active' : ''}`} aria-current={current === page ? 'page' : undefined} onClick={onClose}>
              <Icon size={18} aria-hidden="true" />
              {text}
            </a>
          ))}
        </nav>

        <div className="sidebar-footer">
          <StatePill state={state}>{label}</StatePill>
          {backend.version && <div className="sidebar-meta">Backend v{backend.version}</div>}
        </div>
      </aside>
    </>
  );
}
