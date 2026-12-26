import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import VirtualKeyboard from './components/VirtualKeyboard';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <VirtualKeyboard />
  </React.StrictMode>,
);
