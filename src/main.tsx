import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App.tsx'
import './index.css'
import { requestPersistentStorage } from './data/backup'
import { addNewExercises, seedIfEmpty } from './data/seed'
import { initScanJobs } from './measure/scanJobs'
import { initViewportHeal } from './lib/viewportHeal'

// Fire-and-forget: live queries re-render once seeding commits; render never waits.
seedIfEmpty()
  .then(() => addNewExercises())
  .catch((err: unknown) => console.error('Не вдалося заповнити базу', err))
void requestPersistentStorage()
initScanJobs()
initViewportHeal()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
)
