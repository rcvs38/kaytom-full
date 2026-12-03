import React from 'react'
import ReactDOM from 'react-dom/client'
import './i18n'
import './index.css'
import { AppProvider } from './lib/AppContext'
import { CallProvider } from './lib/CallContext'
import { ToastProvider } from './components/Toast'
import { KxProvider } from './lib/kx/KxProvider'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppProvider>
      <CallProvider>
        <ToastProvider>
          <KxProvider>
            <App />
          </KxProvider>
        </ToastProvider>
      </CallProvider>
    </AppProvider>
  </React.StrictMode>,
)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => undefined)
  })
}
