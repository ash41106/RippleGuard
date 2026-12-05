import { useCallback, useEffect, useState } from 'react';
import { invoke } from '../shared/api.js';
import Icon from '../shared/components/Icon.jsx';
import { Logo } from '../shared/components/domain.jsx';
import Portfolio from './Portfolio.jsx';
import Simulator from './Simulator.jsx';
import HoldLookup from './HoldLookup.jsx';
import LedgerPage from './LedgerPage.jsx';
import Settings from './Settings.jsx';
import SampleData from './SampleData.jsx';

const PAGES = [
  { id: 'portfolio', label: 'Portfolio', icon: 'grid' },
  { id: 'simulator', label: 'What-If Simulator', icon: 'flask' },
  { id: 'holds', label: 'Part Hold Lookup', icon: 'search' },
  { id: 'ledger', label: 'Audit Ledger', icon: 'ledger' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'sample', label: 'Sample Data', icon: 'database' },
];

function initialPage() {
  const h = (typeof window !== 'undefined' && window.location.hash.replace('#', '')) || '';
  return PAGES.some((p) => p.id === h) ? h : 'portfolio';
}

export default function App() {
  const [page, setPage] = useState(initialPage);
  const [dash, setDash] = useState({ data: null, loading: true, error: null });

  const loadDashboard = useCallback(async () => {
    setDash((d) => ({ ...d, loading: true, error: null }));
    try {
      const data = await invoke('page.getDashboard');
      setDash({ data, loading: false, error: null });
    } catch (error) {
      setDash({ data: null, loading: false, error });
    }
  }, []);
  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const go = useCallback((id) => {
    setPage(id);
    try {
      window.history.replaceState(null, '', `#${id}`);
    } catch {
      /* sandboxed iframe: ignore */
    }
    window.scrollTo?.({ top: 0 });
  }, []);

  const blocked = dash.data?.stats?.blocked;

  return (
    <div className="rg-shell">
      <nav className="rg-nav" aria-label="RippleGuard">
        <div className="rg-nav-brand">
          <Logo size={30} sub="ECO impact radar" />
        </div>
        {PAGES.map((p) => (
          <button key={p.id} type="button" className="rg-nav-item" aria-current={page === p.id ? 'page' : undefined} onClick={() => go(p.id)}>
            <Icon name={p.icon} size={16} />
            <span style={{ flex: 1 }}>{p.label}</span>
            {p.id === 'portfolio' && blocked ? (
              <span className="rg-badge rg-badge--danger" aria-label={`${blocked} blocked`}>
                {blocked}
              </span>
            ) : null}
          </button>
        ))}
        <div className="rg-nav-foot">
          <span className="rg-row" style={{ gap: 6 }}>
            <Icon name="lock" size={12} /> Zero egress · runs on Atlassian
          </span>
          <span>Forge app · v1.0</span>
        </div>
      </nav>
      <main className="rg-main" id="rg-main">
        {page === 'portfolio' && <Portfolio dash={dash} reload={loadDashboard} go={go} />}
        {page === 'simulator' && <Simulator />}
        {page === 'holds' && <HoldLookup dash={dash} reload={loadDashboard} />}
        {page === 'ledger' && <LedgerPage dash={dash} go={go} />}
        {page === 'settings' && <Settings />}
        {page === 'sample' && <SampleData onChanged={loadDashboard} />}
      </main>
    </div>
  );
}
