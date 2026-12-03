import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// S00-C1 shell only: no routing, auth, state, API or feature code.
function App() {
  return <main>EMS</main>;
}

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
