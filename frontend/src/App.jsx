import { useEffect, useState } from 'react';
import { Menu, WifiOff } from 'lucide-react';
import Sidebar from './components/Sidebar';
import { ToastProvider } from './components/Toast';
import { useHashRoute } from './hooks/useHashRoute';
import { useBackendHealth } from './hooks/useBackendHealth';
import DashboardPage from './pages/DashboardPage';
import TasksPage from './pages/TasksPage';
import DevOpsPage from './pages/DevOpsPage';

const TITLES = { dashboard: 'Dashboard', tasks: 'Tasks', devops: 'DevOps Status' };

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export default function App() {
  const route = useHashRoute();
  const backend = useBackendHealth();
  const online = useOnline();
  const [navOpen, setNavOpen] = useState(false);
  const page = TITLES[route.page] ? route.page : 'dashboard';

  useEffect(() => {
    document.title = `${TITLES[page]} · DevOps TaskManager`;
  }, [page]);

  return (
    <ToastProvider>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        Skip to content
      </a>
      <div className="layout">
        <Sidebar current={page} open={navOpen} onClose={() => setNavOpen(false)} backend={backend} />
        <div className="content">
          <header className="topbar">
            <button className="icon-btn" onClick={() => setNavOpen(true)} aria-label="Open navigation">
              <Menu size={20} />
            </button>
            <span className="topbar-title">{TITLES[page]}</span>
          </header>

          {!online && (
            <div className="banner banner-warn" role="alert">
              <WifiOff size={16} aria-hidden="true" /> Your browser is offline. Changes cannot be saved until the connection returns.
            </div>
          )}
          {online && backend.lastChecked && !backend.online && (
            <div className="banner banner-error" role="alert">
              Backend API unreachable: {backend.error}{' '}
              <button className="btn btn-sm btn-secondary" onClick={backend.recheck}>
                Retry
              </button>
            </div>
          )}

          <main id="main" tabIndex={-1}>
            {page === 'dashboard' && <DashboardPage backend={backend} />}
            {page === 'tasks' && <TasksPage key={route.query.toString()} route={route} />}
            {page === 'devops' && <DevOpsPage />}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
