import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import { App } from './App';
import { DownloadPopupView } from './components/DownloadPopupView';

const popupId = new URLSearchParams(window.location.search).get('popup');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {popupId ? <DownloadPopupView popupId={popupId} /> : <App />}
  </React.StrictMode>,
);
