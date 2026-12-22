import './styles/tokens.css';
import './styles/components.css';
import { AdminApp } from './admin/AdminApp';
import { PosApp } from './pos/PosApp';

const root = document.getElementById('app');
if (root) {
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/admin')) {
    document.title = 'Abarrotes el Profe — Panel Administrativo';
    new AdminApp(root);
  } else {
    document.title = 'Abarrotes el Profe — Terminal POS';
    new PosApp(root);
  }
}
