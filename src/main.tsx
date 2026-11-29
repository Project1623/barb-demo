import {createRoot} from 'react-dom/client';
import {LazyMotion, domAnimation} from 'motion/react';
import './utils/quality';
import App from './App.tsx';
import './index.css';

if (
  import.meta.env.DEV &&
  typeof PerformanceObserver !== 'undefined' &&
  Array.isArray(PerformanceObserver.supportedEntryTypes) &&
  PerformanceObserver.supportedEntryTypes.includes('longtask')
) {
  try {
    const longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        console.debug(
          `[longtask] ${entry.name} ${Math.round(entry.duration)}ms @ ${Math.round(entry.startTime)}ms`
        );
      }
    });
    longTaskObserver.observe({ type: 'longtask', buffered: true });
  } catch {
    // Ignore unsupported longtask observer
  }
}

createRoot(document.getElementById('root')!).render(
  <LazyMotion features={domAnimation}>
    <App />
  </LazyMotion>
);

