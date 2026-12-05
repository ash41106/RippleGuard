import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../shared/styles.css';
import { enableTheme } from '../shared/theme.js';
import { MOCK_MODE } from '../shared/api.js';
import { ToastProvider } from '../shared/components/ui.jsx';
import App from './App.jsx';

enableTheme();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ToastProvider>
      <App />
      {MOCK_MODE ? <span className="rg-mock-flag" title="Running outside Forge with mock data (src/shared/mock.js)">MOCK DATA</span> : null}
    </ToastProvider>
  </StrictMode>
);
