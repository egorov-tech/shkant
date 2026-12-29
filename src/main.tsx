import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/commissioner/index.css'
import './styles.css'
import { App } from './App'
import { Remote } from './Remote'

createRoot(document.getElementById('root')!).render(<StrictMode>{import.meta.env.VITE_SERVER ? <Remote /> : <App />}</StrictMode>)
